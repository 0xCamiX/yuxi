//! Catalog (turbines and bases) and field calibration.

use super::{IdArgs, NoArgs};
use crate::app::core::{new_id, Ctx};
use crate::app::registry::{MinRole, Registry};
use crate::domain::catalog::{Catalog, CatalogChange, Measurement, ModelCalibration, TurbineBase, TurbineModel};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::Role;
use crate::engine::calibration;
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("catalog_get", MinRole::Advisor, catalog_get);
    r.register("turbine_save", MinRole::Engineer, turbine_save);
    r.register("base_save", MinRole::Admin, base_save);
    r.register("measurements_list", MinRole::Advisor, measurements_list);
    r.register("measurement_save", MinRole::Engineer, measurement_save);
    r.register("measurement_delete", MinRole::Engineer, measurement_delete);
    r.register("calibration_apply", MinRole::Engineer, calibration_apply);
}

/// Range of the correction factor the catalog accepts; "apply calibration"
/// clamps to the same range so both stay equal.
const FACTOR_RANGE: (f64, f64) = (0.2, 3.0);

#[derive(Serialize)]
struct CatalogWithHistory {
    catalog: Catalog,
    history: Vec<CatalogChange>,
}

fn catalog_get(ctx: &Ctx, _args: NoArgs) -> AppResult<CatalogWithHistory> {
    Ok(CatalogWithHistory { catalog: ctx.repos().catalog.catalog()?, history: ctx.repos().catalog.history(60)? })
}

#[derive(Deserialize)]
struct TurbineArgs {
    turbine: TurbineModel,
}

fn turbine_save(ctx: &Ctx, args: TurbineArgs) -> AppResult<TurbineModel> {
    let user = ctx.user()?;
    let mut t = args.turbine;
    if t.id.is_empty() {
        t.id = format!("turbine-{}", &new_id()[..8]);
    }
    if t.name.trim().is_empty() || !(t.throat_cm > 0.0) {
        return Err(AppError::validation(keys::ERROR_TURBINE_NAME_OR_THROAT_MISSING));
    }
    if !(t.nominal_diameter_in > 0.0) {
        return Err(AppError::validation(keys::ERROR_TURBINE_NOMINAL_DIAMETER_MISSING));
    }
    if t.curve.len() < 2 || t.curve.iter().any(|p| !(p.wind_kmh >= 0.0) || !(p.flow_m3h >= 0.0)) {
        return Err(AppError::validation(keys::ERROR_TURBINE_CURVE_TOO_SHORT));
    }
    t.curve.sort_by(|a, b| a.wind_kmh.total_cmp(&b.wind_kmh));
    if t.curve.windows(2).any(|w| (w[1].wind_kmh - w[0].wind_kmh).abs() < 1e-9) {
        return Err(AppError::validation(keys::ERROR_TURBINE_CURVE_DUPLICATE_WIND));
    }
    if !(0.2..=1.0).contains(&t.throat_cd) || !(FACTOR_RANGE.0..=FACTOR_RANGE.1).contains(&t.correction_factor) || t.startup_wind_ms < 0.0 {
        return Err(AppError::validation(keys::ERROR_TURBINE_COEFFICIENTS_OUT_OF_RANGE));
    }
    // Prices and withdrawals belong to the admin; curves and calibration, to the engineer.
    let catalog = ctx.repos().catalog.catalog()?;
    let (previous_price, previous_active) = catalog.turbine(&t.id).map_or((None, true), |x| (x.price, x.active));
    if (previous_price != t.price || previous_active != t.active) && user.role < Role::Admin {
        return Err(AppError::forbidden(keys::ERROR_TURBINE_PRICE_ADMIN_ONLY));
    }
    ctx.repos().catalog.save_turbine(&t, &user.name)?;
    Ok(t)
}

#[derive(Deserialize)]
struct BaseArgs {
    base: TurbineBase,
}

fn base_save(ctx: &Ctx, args: BaseArgs) -> AppResult<TurbineBase> {
    let mut b = args.base;
    if b.id.is_empty() {
        b.id = format!("base-{}", &new_id()[..8]);
    }
    if b.name.trim().is_empty() || b.roof_materials.is_empty() {
        return Err(AppError::validation(keys::ERROR_BASE_NAME_OR_MATERIALS_MISSING));
    }
    ctx.repos().catalog.save_base(&b, &ctx.user()?.name)?;
    Ok(b)
}

fn measurements_list(ctx: &Ctx, _args: NoArgs) -> AppResult<Vec<ModelCalibration>> {
    let catalog = ctx.repos().catalog.catalog()?;
    let all = ctx.repos().catalog.measurements()?;
    Ok(catalog
        .turbines
        .iter()
        .map(|t| {
            let mut evaluated: Vec<_> = all.iter().filter(|m| m.model_id == t.id).map(|m| calibration::evaluate(t, m)).collect();
            evaluated.sort_by(|a, b| b.measurement.date.cmp(&a.measurement.date));
            ModelCalibration {
                model_id: t.id.clone(),
                name: t.name.clone(),
                current_factor: t.correction_factor,
                suggested_factor: calibration::suggested_factor(&evaluated).map(|f| f.clamp(FACTOR_RANGE.0, FACTOR_RANGE.1)),
                measurements: evaluated,
            }
        })
        .collect())
}

#[derive(Deserialize)]
struct MeasurementArgs {
    measurement: Measurement,
}

fn measurement_save(ctx: &Ctx, args: MeasurementArgs) -> AppResult<Measurement> {
    let mut m = args.measurement;
    if ctx.repos().catalog.catalog()?.turbine(&m.model_id).is_none() {
        return Err(AppError::not_found(keys::ERROR_NOT_FOUND_TURBINE_MODEL).with("id", m.model_id.as_str()));
    }
    if !(m.throat_speed_ms > 0.0) || m.site.trim().is_empty() {
        return Err(AppError::validation(keys::ERROR_MEASUREMENT_SITE_OR_SPEED_MISSING));
    }
    if m.id.is_empty() {
        m.id = new_id();
    }
    m.recorded_by = ctx.user()?.name.clone();
    ctx.repos().catalog.save_measurement(&m)?;
    Ok(m)
}

fn measurement_delete(ctx: &Ctx, args: IdArgs) -> AppResult<()> {
    ctx.repos().catalog.delete_measurement(&args.id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalibrationArgs {
    model_id: String,
}

/// Sets the model's correction factor to the one its measurements suggest.
fn calibration_apply(ctx: &Ctx, args: CalibrationArgs) -> AppResult<TurbineModel> {
    let repos = ctx.repos();
    let mut t = repos.catalog.catalog()?.turbine(&args.model_id).cloned().ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_TURBINE_MODEL).with("id", args.model_id.as_str()))?;
    let evaluated: Vec<_> = repos.catalog.measurements()?.iter().filter(|m| m.model_id == args.model_id).map(|m| calibration::evaluate(&t, m)).collect();
    let factor = calibration::suggested_factor(&evaluated).ok_or_else(|| AppError::validation(keys::ERROR_CALIBRATION_NO_MEASUREMENTS))?;
    t.correction_factor = factor.clamp(FACTOR_RANGE.0, FACTOR_RANGE.1);
    repos.catalog.save_turbine(&t, &ctx.user()?.name)?;
    Ok(t)
}
