//! First run: starting catalog, an admin without PIN and the demo project,
//! written in the language the installation starts in. Only names and notes
//! change with the language; every number is the same.

use crate::domain::building::{BuildingModel, DataOrigin, HeatSource, Opening, OpeningKind, Question, UseType, WallId};
use crate::domain::catalog::Catalog;
use crate::domain::climate::{city_climate, generate_scenarios};
use crate::domain::message::AppResult;
use crate::domain::project::{Client, Consent, InternalLoads, Location, LocationSource, Operation, Parameters, Project, ProjectStatus, Shelter, SiteMeasurements, Terrain};
use crate::domain::settings::{Locale, Preferences, Role, User};
use crate::ports::repository::Repositories;

pub const ADMIN_ID: &str = "admin";

fn text(locale: Locale, en: &str, es: &str) -> String {
    match locale {
        Locale::En => en.to_string(),
        Locale::Es => es.to_string(),
    }
}

/// Seeds an empty installation; does nothing once there is a user. Returns
/// whether it seeded.
pub fn ensure_seeded(repos: &Repositories, locale: Option<Locale>) -> AppResult<bool> {
    if !repos.users.list()?.is_empty() {
        // Installations seeded before the catalog had coatings or fans get the starting ones.
        let catalog = repos.catalog.catalog()?;
        let installed = repos.settings.install_locale()?.unwrap_or_default();
        if catalog.coatings.is_empty() {
            repos.catalog.seed(&Catalog { coatings: Catalog::initial_coatings(installed), ..Default::default() })?;
        }
        if catalog.fans.is_empty() {
            repos.catalog.seed(&Catalog { fans: Catalog::initial_fans(installed), ..Default::default() })?;
        }
        return Ok(false);
    }
    let locale = locale.unwrap_or_default();
    let existing = repos.catalog.catalog()?;
    if existing.turbines.is_empty() && existing.bases.is_empty() {
        repos.catalog.seed(&Catalog::initial(locale))?;
    }
    repos.users.save(&User { id: ADMIN_ID.into(), name: text(locale, "Administrator", "Administrador"), role: Role::Admin, has_pin: false, active: true })?;
    repos.settings.set_install_locale(locale)?;
    repos.settings.save_preferences(ADMIN_ID, &Preferences::for_locale(locale))?;
    Ok(true)
}

/// Demo project: the 30 × 20 m warehouse of the design document, in Bogotá,
/// with a model and scenarios but no photos.
pub fn sample_project(locale: Locale, id: &str, author: &str, ai_budget_usd: f64, now: &str) -> (Project, BuildingModel, String) {
    let climate = city_climate("Bogotá", now).expect("preset city");
    let mut scenarios = generate_scenarios(&climate, None);
    for s in &mut scenarios {
        // In the afternoon the gate only opens for loading: that is the problem behind the visit.
        s.opening_states.insert("P1".into(), 0.1);
    }
    let project = Project {
        id: id.to_string(),
        name: text(locale, "Sample · 30 × 20 m warehouse", "Ejemplo · Bodega de 30 × 20 m"),
        client: Client { name: text(locale, "Sample client", "Cliente de ejemplo"), contact: text(locale, "Demo data", "Datos de demostración"), ..Default::default() },
        location: Location {
            address: text(locale, "Industrial zone", "Zona industrial"),
            city: "Bogotá".into(),
            lat: Some(4.711),
            lon: Some(-74.072),
            altitude_m: 2600.0,
            terrain: Terrain::Suburban,
            shelter: Shelter::SemiSheltered,
            source: LocationSource::City,
            maps_url: String::new(),
        },
        use_type: UseType::Warehouse,
        status: ProjectStatus::Model,
        measurements: SiteMeasurements {
            length_m: Some(30.0),
            width_m: Some(20.0),
            eave_height_m: Some(6.0),
            reference_description: text(locale, "Main gate", "Portón principal"),
            reference_length_m: Some(4.0),
        },
        consent: Consent { granted: false, note: text(locale, "Demo project with no photos or client data.", "Proyecto de demostración sin fotos ni datos de clientes."), ..Default::default() },
        parameters: Parameters { target_ach: 6.0, max_indoor_temp_c: Some(26.0), loads: InternalLoads { people: 8, heat_per_person_w: 100.0, lighting_w_m2: 8.0 }, design_month: None, operation: Operation::default() },
        climate: Some(climate),
        scenarios,
        proposals: vec![],
        active_proposal_id: None,
        skipped_shots: vec![],
        ai_budget_usd,
        created_by: author.to_string(),
        created_at: now.to_string(),
        updated_at: now.to_string(),
    };

    let mut model = BuildingModel::base(UseType::Warehouse, 30.0, 20.0, 6.0);
    model.envelope.ridge_height_m = 8.0;
    model.envelope.wall_a_azimuth_deg = 160.0;
    model.walls.b.party_wall = true;
    let opening = |id: &str, kind, wall, position_m: f64, width_m: f64, height_m: f64, sill_height_m: f64, openable_fraction: f64, confidence: f64, origin| Opening {
        id: id.into(),
        kind,
        wall,
        position_m,
        width_m,
        height_m,
        sill_height_m,
        openable_fraction,
        insect_screen: false,
        security_bars: false,
        confidence,
        photos: vec![],
        origin,
        note: String::new(),
        pending_fields: vec![],
    };
    model.openings = vec![
        opening("P1", OpeningKind::Gate, WallId::A, 15.0, 4.0, 4.5, 0.0, 1.0, 0.9, DataOrigin::Ai),
        opening("V1", OpeningKind::Window, WallId::C, 6.0, 2.0, 1.0, 2.2, 0.5, 0.8, DataOrigin::Ai),
        opening("V2", OpeningKind::Window, WallId::C, 15.0, 2.0, 1.0, 2.2, 0.5, 0.5, DataOrigin::Ai),
        opening("V3", OpeningKind::Window, WallId::C, 24.0, 2.0, 1.0, 2.2, 0.5, 0.8, DataOrigin::Ai),
        opening("P2", OpeningKind::Door, WallId::D, 4.0, 1.0, 2.1, 0.0, 1.0, 1.0, DataOrigin::Advisor),
    ];
    model.heat_sources = vec![HeatSource {
        x_m: Some(22.0),
        y_m: Some(12.0),
        length_m: 2.0,
        width_m: 1.5,
        height_m: 1.8,
        ..HeatSource::new("H1", &text(locale, "Curing oven", "Horno de curado"), Some(12.0))
    }];
    model.questions = vec![Question {
        id: "Q1".into(),
        text: text(
            locale,
            "Can window V2 be opened? In the photo it looks blocked by shelving.",
            "¿La ventana V2 se puede abrir? En la foto se ve bloqueada por estantería.",
        ),
        critical: false,
        answer: String::new(),
        resolved: false,
        message: None,
        internal: false,
    }];
    (project, model, text(locale, "Demo model", "Modelo de demostración"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::sqlite;

    #[test]
    fn seeds_once_in_the_requested_language() {
        let dir = tempfile::tempdir().unwrap();
        let repos = sqlite::open(dir.path()).unwrap();
        assert!(ensure_seeded(&repos, Some(Locale::Es)).unwrap());
        let users = repos.users.list().unwrap();
        assert_eq!((users.len(), users[0].id.as_str(), users[0].name.as_str(), users[0].role, users[0].has_pin), (1, "admin", "Administrador", Role::Admin, false));
        let catalog = repos.catalog.catalog().unwrap();
        assert_eq!((catalog.turbines.len(), catalog.bases.len()), (2, 5));
        assert!(catalog.turbines.iter().any(|t| t.name == "Extractor eólico 31\" aluminio"));
        assert!(repos.catalog.history(10).unwrap().is_empty(), "seeding leaves no history");
        assert_eq!(repos.settings.install_locale().unwrap(), Some(Locale::Es));
        assert_eq!(repos.settings.preferences("admin").unwrap().unwrap().locale, Locale::Es);

        // A second call, or reopening, changes nothing: not even the language.
        assert!(!ensure_seeded(&repos, Some(Locale::En)).unwrap());
        drop(repos);
        let repos = sqlite::open(dir.path()).unwrap();
        assert!(!ensure_seeded(&repos, None).unwrap());
        assert_eq!(repos.users.list().unwrap()[0].name, "Administrador");
        assert_eq!(repos.catalog.catalog().unwrap().turbines.len(), 2);
    }

    #[test]
    fn defaults_to_english() {
        let dir = tempfile::tempdir().unwrap();
        let repos = sqlite::open(dir.path()).unwrap();
        ensure_seeded(&repos, None).unwrap();
        assert_eq!(repos.users.list().unwrap()[0].name, "Administrator");
        assert!(repos.catalog.catalog().unwrap().bases.iter().any(|b| b.name == "Collar base for concrete slabs"));
        assert_eq!(repos.settings.install_locale().unwrap(), Some(Locale::En));
    }

    #[test]
    fn the_sample_has_the_same_numbers_in_both_languages() {
        let (en, model_en, note_en) = sample_project(Locale::En, "p", "Ana", 5.0, "2026-11-09T10:00:00");
        let (es, model_es, note_es) = sample_project(Locale::Es, "p", "Ana", 5.0, "2026-11-09T10:00:00");
        assert_eq!(en.name, "Sample · 30 × 20 m warehouse");
        assert_eq!(es.name, "Ejemplo · Bodega de 30 × 20 m");
        assert_eq!((note_en.as_str(), note_es.as_str()), ("Demo model", "Modelo de demostración"));
        assert_eq!((en.scenarios.clone(), en.parameters.clone(), en.location.altitude_m), (es.scenarios.clone(), es.parameters.clone(), es.location.altitude_m));
        assert_eq!((en.scenarios.len(), en.scenarios[1].wind_kmh, en.scenarios[1].opening_state("P1")), (3, 6.1, 0.1));
        assert_eq!((en.location.altitude_m, en.parameters.target_ach, en.parameters.loads.people, en.status), (2600.0, 6.0, 8, ProjectStatus::Model));
        assert_eq!((model_en.total_volume(), model_en.openings.len(), model_en.envelope.wall_a_azimuth_deg), (4200.0, 5, 160.0));
        assert!(model_en.walls.b.party_wall && !model_en.has_errors());
        assert_eq!(model_en.openings, model_es.openings);
        assert_eq!(model_en.heat_sources[0].power_kw, model_es.heat_sources[0].power_kw);
        assert_ne!(model_en.questions[0].text, model_es.questions[0].text);
    }
}
