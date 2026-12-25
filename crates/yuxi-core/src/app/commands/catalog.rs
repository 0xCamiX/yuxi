//! Catalog (turbines, bases, coatings and wall fans) and field calibration.

use super::{IdArgs, NoArgs};
use crate::app::core::{new_id, Ctx};
use crate::app::registry::{MinRole, Registry};
use crate::domain::catalog::{Catalog, CatalogChange, FanModel, Measurement, ModelCalibration, RoofCoating, TurbineBase, TurbineModel};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::settings::Role;
use crate::engine::{calibration, roof};
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("catalog_get", MinRole::Advisor, catalog_get);
    r.register("turbine_save", MinRole::Engineer, turbine_save);
    r.register("base_save", MinRole::Admin, base_save);
    r.register("coating_save", MinRole::Admin, coating_save);
    r.register("fan_save", MinRole::Engineer, fan_save);
    r.register("measurements_list", MinRole::Advisor, measurements_list);
    r.register("measurement_save", MinRole::Engineer, measurement_save);
    r.register("measurement_delete", MinRole::Engineer, measurement_delete);
    r.register("calibration_apply", MinRole::Engineer, calibration_apply);
}

/// Range of the correction factor the catalog accepts; "apply calibration"
/// clamps to the same range so both stay equal.
const FACTOR_RANGE: (f64, f64) = (0.2, 3.0);

/// Ranges a coating's field test must stay in.
const COATING_REDUCTION_RANGE: (f64, f64) = (1.0, 60.0);
const COATING_TEST_SOLAR_RANGE: (f64, f64) = (300.0, 1200.0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogWithHistory {
    catalog: Catalog,
    history: Vec<CatalogChange>,
    /// Share of the sun each coating leaves the roof absorbing, by coating id:
    /// what the engine makes of its field test.
    coating_absorptance: std::collections::BTreeMap<String, f64>,
}

fn catalog_get(ctx: &Ctx, _args: NoArgs) -> AppResult<CatalogWithHistory> {
    let catalog = ctx.repos().catalog.catalog()?;
    let coating_absorptance = catalog.coatings.iter().map(|c| (c.id.clone(), roof::coating_absorptance(c))).collect();
    Ok(CatalogWithHistory { catalog, history: ctx.repos().catalog.history(60)?, coating_absorptance })
}

#[derive(Deserialize)]
struct CoatingArgs {
    coating: RoofCoating,
}

#[derive(Serialize)]
struct SavedCoating {
    coating: RoofCoating,
    absorptance: f64,
}

fn coating_save(ctx: &Ctx, args: CoatingArgs) -> AppResult<SavedCoating> {
    let mut c = args.coating;
    if c.id.is_empty() {
        c.id = format!("coating-{}", &new_id()[..8]);
    }
    c.name = c.name.trim().to_string();
    if c.name.is_empty() {
        return Err(AppError::validation(keys::ERROR_COATING_NAME_MISSING));
    }
    if !(COATING_REDUCTION_RANGE.0..=COATING_REDUCTION_RANGE.1).contains(&c.surface_reduction_c) {
        return Err(AppError::validation(keys::ERROR_COATING_REDUCTION_OUT_OF_RANGE).with("min", COATING_REDUCTION_RANGE.0).with("max", COATING_REDUCTION_RANGE.1));
    }
    if !(COATING_TEST_SOLAR_RANGE.0..=COATING_TEST_SOLAR_RANGE.1).contains(&c.test_solar_wm2) {
        return Err(AppError::validation(keys::ERROR_COATING_TEST_SOLAR_OUT_OF_RANGE).with("min", COATING_TEST_SOLAR_RANGE.0).with("max", COATING_TEST_SOLAR_RANGE.1));
    }
    if !c.includes_labor {
        c.labor_price_per_m2 = None;
    }
    ctx.repos().catalog.save_coating(&c, &ctx.user()?.name)?;
    Ok(SavedCoating { absorptance: roof::coating_absorptance(&c), coating: c })
}

#[derive(Deserialize)]
struct FanArgs {
    fan: FanModel,
}

fn fan_save(ctx: &Ctx, args: FanArgs) -> AppResult<FanModel> {
    let user = ctx.user()?;
    let mut f = args.fan;
    if f.id.is_empty() {
        f.id = format!("fan-{}", &new_id()[..8]);
    }
    f.name = f.name.trim().to_string();
    if f.name.is_empty() || !(f.diameter_cm > 0.0) {
        return Err(AppError::validation(keys::ERROR_FAN_NAME_OR_DIAMETER_MISSING));
    }
    f.curve.sort_by(|a, b| a.pressure_pa.total_cmp(&b.pressure_pa));
    let first_at_zero = f.curve.first().is_some_and(|p| p.pressure_pa.abs() < 1e-9 && p.flow_m3h > 0.0);
    let rising = f.curve.windows(2).all(|w| w[1].pressure_pa > w[0].pressure_pa + 1e-9 && w[1].flow_m3h <= w[0].flow_m3h + 1e-9);
    if f.curve.len() < 2 || !first_at_zero || !rising || f.curve.iter().any(|p| !(p.flow_m3h >= 0.0)) {
        return Err(AppError::validation(keys::ERROR_FAN_CURVE_INVALID));
    }
    if !f.includes_labor {
        f.labor_price = None;
    }
    // As with the turbines: the curve belongs to the engineer, prices and withdrawals to the admin.
    let sales = |x: &FanModel| (x.price, x.includes_labor, x.labor_price, x.active);
    let catalog = ctx.repos().catalog.catalog()?;
    if catalog.fan(&f.id).map_or((None, false, None, true), sales) != sales(&f) && user.role < Role::Admin {
        return Err(AppError::forbidden(keys::ERROR_TURBINE_PRICE_ADMIN_ONLY));
    }
    ctx.repos().catalog.save_fan(&f, &user.name)?;
    Ok(f)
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
    if !t.includes_labor {
        t.labor_price = None;
    }
    let sales = |x: &TurbineModel| (x.price, x.includes_labor, x.labor_price, x.active);
    let catalog = ctx.repos().catalog.catalog()?;
    if catalog.turbine(&t.id).map_or((None, false, None, true), sales) != sales(&t) && user.role < Role::Admin {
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
