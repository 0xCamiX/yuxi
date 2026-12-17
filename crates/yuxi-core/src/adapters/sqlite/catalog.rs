//! Catalog of turbines and bases with its audit trail, and the field
//! measurements used to calibrate the turbine models.

use super::{enum_from_text, enum_text, to_json, SqliteStore};
use crate::clock::now;
use crate::domain::catalog::{Catalog, CatalogAction, CatalogChange, CatalogEntity, FanModel, Measurement, RoofCoating, TurbineBase, TurbineModel};
use crate::domain::message::AppResult;
use crate::ports::repository::CatalogRepository;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::Value;

impl SqliteStore {
    fn save_catalog_item<T: Serialize>(&self, table: &str, entity: CatalogEntity, id: &str, item: &T, user: &str) -> AppResult<()> {
        let after = serde_json::to_value(item)?;
        let c = self.conn();
        let before: Option<String> = c.query_row(&format!("SELECT doc FROM {table} WHERE id = ?1"), [id], |r| r.get(0)).optional()?;
        if before.as_deref().and_then(|b| serde_json::from_str::<Value>(b).ok()).as_ref() == Some(&after) {
            return Ok(());
        }
        c.execute(&format!("INSERT INTO {table} (id, doc) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET doc = ?2"), params![id, after.to_string()])?;
        let action = if before.is_some() { CatalogAction::Updated } else { CatalogAction::Created };
        c.execute(
            "INSERT INTO catalog_history (changed_at, user_name, entity, entity_id, action, before_doc, after_doc) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![now(), user, enum_text(&entity)?, id, enum_text(&action)?, before, after.to_string()],
        )?;
        Ok(())
    }
}

impl CatalogRepository for SqliteStore {
    fn catalog(&self) -> AppResult<Catalog> {
        Ok(Catalog { turbines: self.docs("turbines")?, bases: self.docs("bases")?, coatings: self.docs("coatings")?, fans: self.docs("fans")? })
    }

    fn seed(&self, catalog: &Catalog) -> AppResult<()> {
        let c = self.conn();
        // Items that already exist are left as they are: seeding never overwrites an edit.
        for t in &catalog.turbines {
            c.execute("INSERT OR IGNORE INTO turbines (id, doc) VALUES (?1, ?2)", params![t.id, to_json(t)?])?;
        }
        for b in &catalog.bases {
            c.execute("INSERT OR IGNORE INTO bases (id, doc) VALUES (?1, ?2)", params![b.id, to_json(b)?])?;
        }
        for k in &catalog.coatings {
            c.execute("INSERT OR IGNORE INTO coatings (id, doc) VALUES (?1, ?2)", params![k.id, to_json(k)?])?;
        }
        for f in &catalog.fans {
            c.execute("INSERT OR IGNORE INTO fans (id, doc) VALUES (?1, ?2)", params![f.id, to_json(f)?])?;
        }
        Ok(())
    }

    fn save_turbine(&self, turbine: &TurbineModel, user: &str) -> AppResult<()> {
        self.save_catalog_item("turbines", CatalogEntity::Turbine, &turbine.id, turbine, user)
    }

    fn save_base(&self, base: &TurbineBase, user: &str) -> AppResult<()> {
        self.save_catalog_item("bases", CatalogEntity::Base, &base.id, base, user)
    }

    fn save_coating(&self, coating: &RoofCoating, user: &str) -> AppResult<()> {
        self.save_catalog_item("coatings", CatalogEntity::Coating, &coating.id, coating, user)
    }

    fn save_fan(&self, fan: &FanModel, user: &str) -> AppResult<()> {
        self.save_catalog_item("fans", CatalogEntity::Fan, &fan.id, fan, user)
    }

    fn history(&self, limit: u32) -> AppResult<Vec<CatalogChange>> {
        type HistoryRow = (i64, String, String, String, String, String, Option<String>, Option<String>);
        let rows: Vec<HistoryRow> = {
            let c = self.conn();
            let mut s = c.prepare("SELECT id, changed_at, user_name, entity, entity_id, action, before_doc, after_doc FROM catalog_history ORDER BY id DESC LIMIT ?1")?;
            let rows = s.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))?.collect::<Result<Vec<_>, _>>()?;
            rows
        };
        let value = |s: Option<String>| s.and_then(|x| serde_json::from_str(&x).ok());
        rows.into_iter()
            .map(|(id, date, user, entity, entity_id, action, before, after)| {
                Ok(CatalogChange { id, date, user, entity: enum_from_text(&entity)?, entity_id, action: enum_from_text(&action)?, before: value(before), after: value(after) })
            })
            .collect()
    }

    fn save_measurement(&self, m: &Measurement) -> AppResult<()> {
        self.conn().execute(
            "INSERT INTO measurements (id, model_id, doc) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET model_id = ?2, doc = ?3",
            params![m.id, m.model_id, to_json(m)?],
        )?;
        Ok(())
    }

    fn measurements(&self) -> AppResult<Vec<Measurement>> {
        self.docs("measurements")
    }

    fn delete_measurement(&self, id: &str) -> AppResult<()> {
        self.conn().execute("DELETE FROM measurements WHERE id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::adapters::sqlite::open;
    use crate::domain::catalog::{Catalog, CatalogAction, CatalogEntity, Measurement};
    use crate::domain::settings::{Locale, Role, Settings, User};

    #[test]
    fn seeds_catalog_and_admin() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        r.catalog.seed(&Catalog::initial(Locale::En)).unwrap();
        r.users.save(&User { id: "admin".into(), name: "Administrator".into(), role: Role::Admin, has_pin: false, active: true }).unwrap();
        assert_eq!(r.catalog.catalog().unwrap().turbines.len(), 2);
        assert_eq!(r.catalog.catalog().unwrap().bases.len(), 5);
        assert_eq!(r.catalog.catalog().unwrap().coatings.len(), 1);
        let u = r.users.list().unwrap();
        assert_eq!((u.len(), u[0].role, u[0].has_pin), (1, Role::Admin, false));
        // Seeding leaves no trace in the history.
        assert!(r.catalog.history(10).unwrap().is_empty());
        // Reopening, or seeding again in another language, does not duplicate or overwrite.
        drop(r);
        let r = open(dir.path()).unwrap();
        r.catalog.seed(&Catalog::initial(Locale::Es)).unwrap();
        let catalog = r.catalog.catalog().unwrap();
        assert_eq!((catalog.turbines.len(), catalog.bases.len()), (2, 5));
        assert_eq!(catalog, Catalog {
            turbines: sorted_by_id(Catalog::initial(Locale::En).turbines, |t| t.id.clone()),
            bases: sorted_by_id(Catalog::initial(Locale::En).bases, |b| b.id.clone()),
            coatings: Catalog::initial(Locale::En).coatings,
            fans: Catalog::initial(Locale::En).fans,
        });
        assert_eq!(r.users.list().unwrap().len(), 1);
        assert_eq!(r.settings.settings().unwrap(), Settings::default());
    }

    fn sorted_by_id<T>(mut v: Vec<T>, id: impl Fn(&T) -> String) -> Vec<T> {
        v.sort_by_key(|x| id(x));
        v
    }

    #[test]
    fn catalog_history() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        r.catalog.seed(&Catalog::initial(Locale::En)).unwrap();
        let mut t = r.catalog.catalog().unwrap().turbines[0].clone();
        r.catalog.save_turbine(&t, "admin").unwrap();
        assert!(r.catalog.history(10).unwrap().is_empty(), "saving without changes leaves no trace");
        t.price = Some(850_000.0);
        r.catalog.save_turbine(&t, "admin").unwrap();
        let h = r.catalog.history(10).unwrap();
        assert_eq!((h.len(), h[0].action), (1, CatalogAction::Updated));
        assert_eq!((h[0].entity, h[0].entity_id.as_str(), h[0].user.as_str()), (CatalogEntity::Turbine, t.id.as_str(), "admin"));
        assert_eq!(h[0].after.as_ref().unwrap()["price"], 850_000.0);
        assert!(h[0].before.as_ref().unwrap()["price"].is_null());

        // A new base is recorded as created, with nothing before it; the newest change comes first.
        let mut b = r.catalog.catalog().unwrap().bases[0].clone();
        b.id = "base-new".into();
        r.catalog.save_base(&b, "ana").unwrap();
        let h = r.catalog.history(10).unwrap();
        assert_eq!((h.len(), h[0].action, h[0].entity, h[0].before.is_none()), (2, CatalogAction::Created, CatalogEntity::Base, true));
        assert_eq!(r.catalog.history(1).unwrap().len(), 1);
        assert_eq!(r.catalog.catalog().unwrap().bases.len(), 6);

        assert_eq!(serde_json::to_value(&h[0]).unwrap()["entityId"], "base-new");
        // The price of the thermal paint is a change like any other.
        let mut paint = r.catalog.catalog().unwrap().coatings[0].clone();
        paint.price_per_m2 = Some(18_000.0);
        r.catalog.save_coating(&paint, "admin").unwrap();
        let h = r.catalog.history(10).unwrap();
        assert_eq!((h.len(), h[0].entity, h[0].action, h[0].entity_id.as_str()), (3, CatalogEntity::Coating, CatalogAction::Updated, "coating-thermal"));
        assert_eq!(r.catalog.catalog().unwrap().coatings[0].price_per_m2, Some(18_000.0));
        // So is the curve of a wall fan.
        let mut fan = r.catalog.catalog().unwrap().fans[0].clone();
        fan.curve[1].flow_m3h = 7500.0;
        r.catalog.save_fan(&fan, "eng").unwrap();
        let h = r.catalog.history(10).unwrap();
        assert_eq!((h.len(), h[0].entity, h[0].entity_id.as_str()), (4, CatalogEntity::Fan, "fan-24"));
        assert_eq!(r.catalog.catalog().unwrap().fan("fan-24").unwrap().curve[1].flow_m3h, 7500.0);
    }

    #[test]
    fn measurements_are_saved_updated_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let r = open(dir.path()).unwrap();
        let mut m = Measurement {
            id: "m1".into(),
            model_id: "turbine-31".into(),
            date: "2026-11-09".into(),
            site: "North warehouse".into(),
            throat_speed_ms: 1.1,
            points_measured: 5,
            wind_ms: 0.0,
            indoor_temp_c: 27.0,
            outdoor_temp_c: 22.0,
            stack_height_m: 6.5,
            altitude_m: 1000.0,
            inlet_area_m2: None,
            note: String::new(),
            recorded_by: "ana".into(),
        };
        r.catalog.save_measurement(&m).unwrap();
        m.throat_speed_ms = 1.3;
        r.catalog.save_measurement(&m).unwrap();
        assert_eq!(r.catalog.measurements().unwrap(), vec![m.clone()]);
        r.catalog.delete_measurement("m1").unwrap();
        assert!(r.catalog.measurements().unwrap().is_empty());
    }
}
