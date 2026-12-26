//! Location, climate and scenarios.

use crate::app::core::{Ctx, ProjectBundle};
use crate::app::registry::{MinRole, Registry};
use crate::clock;
use crate::domain::climate::{city_climate, day_night_scenario, generate_scenarios, summarize};
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::places::NamedPoint;
use crate::domain::project::{Project, Scenario, ScenarioKind};
use crate::services::map_link::{self, Located};
use serde::{Deserialize, Serialize};

pub fn register(r: &mut Registry) {
    r.register("location_elevation", MinRole::Advisor, location_elevation);
    r.register("location_name", MinRole::Advisor, location_name);
    r.register("location_from_link", MinRole::Advisor, location_from_link);
    r.register("climate_download", MinRole::Advisor, climate_download);
    r.register("climate_use_city", MinRole::Advisor, climate_use_city);
    r.register("scenarios_generate", MinRole::Advisor, scenarios_generate);
    r.register("scenarios_day_night", MinRole::Advisor, scenarios_day_night);
}

fn check_coordinates(lat: f64, lon: f64) -> AppResult<()> {
    if (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) {
        Ok(())
    } else {
        Err(AppError::validation(keys::ERROR_LOCATION_OUT_OF_RANGE))
    }
}

#[derive(Deserialize)]
struct PointArgs {
    lat: f64,
    lon: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Elevation {
    elevation_m: f64,
}

fn location_elevation(ctx: &Ctx, args: PointArgs) -> AppResult<Elevation> {
    check_coordinates(args.lat, args.lon)?;
    let weather = ctx.repos().settings.settings()?.weather;
    Ok(Elevation { elevation_m: ctx.core.providers().elevation(&weather).elevation_m(args.lat, args.lon)? })
}

/// What the point is called: the place, its municipality and department.
/// `null` where the map has no name for it.
fn location_name(ctx: &Ctx, args: PointArgs) -> AppResult<Option<NamedPoint>> {
    check_coordinates(args.lat, args.lon)?;
    ctx.core.providers().place_names().name_of(args.lat, args.lon)
}

#[derive(Deserialize)]
struct LinkArgs {
    url: String,
}

/// Reads the point out of the map link the client shared. Short links need network.
fn location_from_link(ctx: &Ctx, args: LinkArgs) -> AppResult<Located> {
    let located = map_link::locate(&args.url, ctx.core.providers().links().as_ref())?;
    check_coordinates(located.lat, located.lon)?;
    Ok(located)
}

/// Rebuilds the scenarios of the stored climate: the three default ones and
/// the average of the day and the night when the project includes it. Custom
/// scenarios are kept, and so are the opening states and occupancy of each
/// generated one.
fn regenerate_scenarios(project: &mut Project) {
    let Some(climate) = &project.climate else { return };
    let previous = std::mem::take(&mut project.scenarios);
    let mut fresh = generate_scenarios(climate, project.parameters.design_month);
    if let Some(old) = previous.iter().find(|s| s.kind == ScenarioKind::DayNight) {
        let average = day_night_scenario(climate, project.parameters.design_month);
        if old.is_design && average.is_some() {
            fresh.iter_mut().for_each(|s| s.is_design = false);
        }
        fresh.extend(average.map(|s| Scenario { is_design: old.is_design, ..s }));
    }
    for n in &mut fresh {
        if let Some(old) = previous.iter().find(|x| x.id == n.id) {
            n.opening_states = old.opening_states.clone();
            n.occupancy = old.occupancy;
        }
    }
    let custom_design = previous.iter().any(|s| s.is_design && !fresh.iter().any(|n| n.id == s.id));
    if custom_design {
        for n in &mut fresh {
            n.is_design = false;
        }
    }
    let custom: Vec<Scenario> = previous.into_iter().filter(|s| !fresh.iter().any(|n| n.id == s.id)).collect();
    fresh.extend(custom);
    project.scenarios = fresh;
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadArgs {
    project_id: String,
}

/// Downloads last calendar year from the configured weather provider and
/// regenerates the default scenarios.
fn climate_download(ctx: &Ctx, args: DownloadArgs) -> AppResult<ProjectBundle> {
    let repos = ctx.repos();
    let mut project = repos.projects.get(&args.project_id)?;
    let (Some(lat), Some(lon)) = (project.location.lat, project.location.lon) else {
        return Err(AppError::validation(keys::ERROR_CLIMATE_COORDINATES_MISSING));
    };
    check_coordinates(lat, lon)?;
    let weather = repos.settings.settings()?.weather;
    let provider = ctx.core.providers().weather(&weather);
    let year = clock::last_full_year();
    let series = provider.hourly(lat, lon, year)?;
    let climate = summarize(&series, provider.id(), provider.licensed(), year, &clock::now())?;
    if project.location.altitude_m == 0.0 {
        // The terrain model (90 m) knows the site better than the weather
        // grid (kilometres); the grid's elevation is the fallback.
        let terrain = ctx.core.providers().elevation(&weather).elevation_m(lat, lon).ok();
        if let Some(e) = terrain.or(climate.elevation_m) {
            project.location.altitude_m = e.round();
        }
    }
    project.climate = Some(climate);
    regenerate_scenarios(&mut project);
    ctx.core.touch(&mut project)?;
    ctx.core.bundle(&args.project_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CityArgs {
    project_id: String,
    city: String,
}

/// Offline monthly averages for a preset city.
fn climate_use_city(ctx: &Ctx, args: CityArgs) -> AppResult<ProjectBundle> {
    let mut project = ctx.repos().projects.get(&args.project_id)?;
    let climate = city_climate(&args.city, &clock::now()).ok_or_else(|| AppError::not_found(keys::ERROR_NOT_FOUND_CITY).with("city", args.city.as_str()))?;
    project.location.lat.get_or_insert(climate.lat);
    project.location.lon.get_or_insert(climate.lon);
    if project.location.city.is_empty() {
        project.location.city = args.city;
    }
    if project.location.altitude_m == 0.0 {
        if let Some(e) = climate.elevation_m {
            project.location.altitude_m = e.round();
        }
    }
    project.climate = Some(climate);
    regenerate_scenarios(&mut project);
    ctx.core.touch(&mut project)?;
    ctx.core.bundle(&args.project_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateArgs {
    project_id: String,
    /// Month to generate from; `None` uses the hottest.
    #[serde(default)]
    month: Option<u32>,
}

fn scenarios_generate(ctx: &Ctx, args: GenerateArgs) -> AppResult<ProjectBundle> {
    let mut project = ctx.repos().projects.get(&args.project_id)?;
    if project.climate.is_none() {
        return Err(AppError::validation(keys::ERROR_CLIMATE_MISSING));
    }
    project.parameters.design_month = args.month;
    regenerate_scenarios(&mut project);
    ctx.core.touch(&mut project)?;
    ctx.core.bundle(&args.project_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DayNightArgs {
    project_id: String,
    include: bool,
}

/// Includes the average of the day and the night among the scenarios, or takes
/// it out. The others stay as the advisor left them.
fn scenarios_day_night(ctx: &Ctx, args: DayNightArgs) -> AppResult<ProjectBundle> {
    let mut project = ctx.repos().projects.get(&args.project_id)?;
    let included = project.scenarios.iter().any(|s| s.kind == ScenarioKind::DayNight);
    if args.include && !included {
        let average = project.climate.as_ref().and_then(|c| day_night_scenario(c, project.parameters.design_month));
        let mut average = average.ok_or_else(|| AppError::validation(keys::ERROR_CLIMATE_MISSING))?;
        // The doors start as in the design scenario, like in any other the advisor adds.
        if let Some(design) = project.scenarios.iter().find(|s| s.is_design) {
            average.opening_states = design.opening_states.clone();
        }
        let at = project.scenarios.iter().position(|s| s.kind == ScenarioKind::Custom).unwrap_or(project.scenarios.len());
        project.scenarios.insert(at, average);
    } else if !args.include && included {
        project.scenarios.retain(|s| s.kind != ScenarioKind::DayNight);
        if !project.scenarios.iter().any(|s| s.is_design) {
            if let Some(s) = project.scenarios.iter_mut().find(|s| s.kind == ScenarioKind::MeanWind) {
                s.is_design = true;
            }
        }
    }
    ctx.core.touch(&mut project)?;
    ctx.core.bundle(&args.project_id)
}
