//! Builds what a shared link shows. The snapshot is assembled field by field
//! from the report data: what is not named here does not leave the computer.

use crate::domain::building::{BuildingModel, DataOrigin};
use crate::domain::catalog::Catalog;
use crate::domain::message::{keys, AppError, AppResult};
use crate::domain::share::{files, ShareOptions, ShareSnapshot, SharedItem, SharedOption, SharedProject, MAX_FILE_BYTES, SNAPSHOT_SCHEMA_VERSION};
use crate::engine::network::SimResult;
use crate::ports::share::ShareFile;
use crate::services::simulation::{active_proposal, Comparison, ReportData, ReportPhases, ReportProposal};
use base64::Engine;

/// The snapshot with the engine's results and the report's view of the proposal.
pub type Snapshot = ShareSnapshot<SimResult, ReportProposal, ReportPhases>;

/// Cells of the flow fields a link carries: enough to see the air path on a
/// phone, light enough to load on mobile data.
pub const FIELD_CELLS: usize = 20_000;

/// The building as the client sees it: geometry and heat, without the
/// advisor's working notes, the photo references or the open questions.
fn public_model(model: &BuildingModel) -> BuildingModel {
    let mut m = model.clone();
    m.questions.clear();
    m.envelope.confidence = 1.0;
    m.roof.confidence = 1.0;
    for o in &mut m.openings {
        o.photos.clear();
        o.note.clear();
        o.pending_fields.clear();
        o.confidence = 1.0;
        o.origin = DataOrigin::Advisor;
    }
    for h in &mut m.heat_sources {
        h.photos.clear();
        h.confidence = 1.0;
        h.origin = DataOrigin::Advisor;
    }
    for v in &mut m.existing_ventilation {
        v.photos.clear();
        v.confidence = 1.0;
        v.origin = DataOrigin::Advisor;
    }
    m
}

fn without_prices(mut p: ReportProposal) -> ReportProposal {
    for g in &mut p.groups {
        g.price = None;
        if let Some(base) = &mut g.base {
            base.price = None;
        }
    }
    if let Some(coating) = &mut p.coating {
        coating.price_per_m2 = None;
    }
    for fan in &mut p.supply_fans {
        fan.price = None;
        fan.labor_price = None;
    }
    p.labor = None;
    p.cost = None;
    p
}

/// The other proposals of the project, each with what it installs and how it
/// does in the design scenario.
fn options(report: &ReportData, comparison: &Comparison, catalog: &Catalog, with_prices: bool) -> Vec<SharedOption> {
    report
        .project
        .proposals
        .iter()
        .filter_map(|p| {
            let row = comparison.proposals.iter().find(|x| x.id == p.id)?;
            let design = row.results.iter().find(|r| Some(&r.scenario_id) == comparison.design_scenario_id.as_ref());
            Some(SharedOption {
                id: p.id.clone(),
                title: p.title.trim().to_string(),
                status: p.status,
                turbines: p
                    .groups
                    .iter()
                    .filter(|g| g.quantity > 0)
                    .map(|g| SharedItem { name: catalog.turbine(&g.model_id).map_or_else(|| g.model_id.clone(), |t| t.name.clone()), quantity: g.quantity })
                    .collect(),
                coating: p.roof_coating.as_ref().map(|c| catalog.coating(&c.coating_id).map_or_else(|| c.coating_id.clone(), |x| x.name.clone())),
                coating_area_m2: row.coating_area_m2,
                supply_fans: row.supply_fans,
                supply_flow_m3h: row.supply_flow_m3h,
                installed_fans: row.installed_fans,
                ach: design.map(|r| r.ach),
                indoor_temp_c: design.map(|r| r.indoor_temp_c),
                roof_surface_temp_c: row.roof_surface_temp_c,
                meets_design: row.meets_design,
                cost: row.cost.filter(|_| with_prices),
                includes_labor: p.includes_labor && with_prices,
            })
        })
        .collect()
}

/// The snapshot of a project as its report describes it today. `comparison`
/// is only given when the other proposals are to be shown; `attached` names
/// the files that travel with it.
pub fn snapshot(report: &ReportData, comparison: Option<&Comparison>, catalog: &Catalog, share: &ShareOptions, attached: Vec<String>) -> Snapshot {
    let project = &report.project;
    let mut proposal = active_proposal(project).cloned();
    // What the advisor quoted for a supply fan, and whether labour is quoted, travel only with the prices.
    if !share.include_prices {
        for p in proposal.iter_mut() {
            p.includes_labor = false;
            for fan in &mut p.supply_fans {
                fan.price = None;
                fan.labor_price = None;
            }
        }
    }
    let used: Vec<String> = proposal.iter().flat_map(|p| p.groups.iter().map(|g| g.model_id.clone())).collect();
    ShareSnapshot {
        schema_version: SNAPSHOT_SCHEMA_VERSION,
        app_version: report.versions.app.clone(),
        engine_version: report.versions.engine.clone(),
        generated_at: report.generated_at.clone(),
        locale: share.locale,
        currency: report.currency.clone(),
        branding: report.branding.clone(),
        project: SharedProject {
            name: project.name.clone(),
            client: project.client.name.clone(),
            city: project.location.city.clone(),
            use_type: project.use_type,
            altitude_m: project.location.altitude_m,
        },
        model: public_model(&report.model),
        scenarios: project.scenarios.clone(),
        design_scenario_id: report.design_scenario_id.clone(),
        target_ach: report.simulation.target_ach,
        ach_range: report.ach_range.clone(),
        current: report.simulation.current.clone(),
        proposed: report.simulation.proposed.clone(),
        proposal,
        proposal_details: report.proposal.clone().map(|p| if share.include_prices { p } else { without_prices(p) }),
        phases: report.phases.clone().map(|mut phases| {
            // Costs and prices of each stage travel only with the prices.
            if !share.include_prices {
                for stage in [&mut phases.first, &mut phases.second, &mut phases.complete] {
                    stage.cost = None;
                    stage.labor = None;
                    for item in &mut stage.items {
                        item.unit_price = None;
                    }
                }
            }
            phases
        }),
        turbines: catalog
            .turbines
            .iter()
            .filter(|t| used.contains(&t.id))
            .cloned()
            .map(|mut t| {
                if !share.include_prices {
                    t.price = None;
                    t.includes_labor = false;
                    t.labor_price = None;
                }
                t
            })
            .collect(),
        options: comparison.filter(|_| share.include_options).map(|c| options(report, c, catalog, share.include_prices)),
        prices_included: share.include_prices,
        warnings: report.warnings.clone(),
        files: attached,
    }
}

/// A file of the link, refused if the service would not take it.
pub fn file(name: &'static str, content_type: &'static str, bytes: Vec<u8>) -> AppResult<ShareFile> {
    if bytes.len() > MAX_FILE_BYTES {
        return Err(AppError::validation(keys::ERROR_SHARE_FILE_TOO_LARGE).with("file", name).with("limit", MAX_FILE_BYTES as f64 / 1e6));
    }
    Ok(ShareFile { name, content_type, bytes })
}

/// The 3D capture the page shows as its preview, from the JPEG data URL the UI sends.
pub fn preview(data_url: &str) -> AppResult<ShareFile> {
    let invalid = || AppError::validation(keys::ERROR_SHARE_PREVIEW_INVALID);
    let encoded = data_url.strip_prefix("data:image/jpeg;base64,").ok_or_else(invalid)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(encoded.as_bytes()).map_err(|_| invalid())?;
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return Err(invalid());
    }
    file(files::PREVIEW, "image/jpeg", bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::building::tests::sample_warehouse;
    use crate::domain::building::{ModelOrigin, ModelVersion, Question};
    use crate::domain::climate::{city_climate, generate_scenarios};
    use crate::domain::project::tests::test_project;
    use crate::domain::project::{Client, Consent, LayoutStrategy, Proposal, ProposalStatus, RoofCoatingUse, TurbineGroup};
    use crate::domain::settings::{Branding, Locale};
    use crate::engine::layout;
    use crate::services::simulation::{build_report, compare, run, ReportInput};

    fn turbines(model: &BuildingModel, id: &str, quantity: u32) -> Proposal {
        Proposal {
            id: id.into(),
            groups: vec![TurbineGroup { model_id: "turbine-31".into(), quantity, neck_height_m: 0.3, strategy: LayoutStrategy::Ridge, positions: layout::place(model, quantity, 50.0, LayoutStrategy::Ridge), base_id: None }],
            ..Default::default()
        }
    }

    fn report_and_catalog() -> (ReportData, Catalog, BuildingModel) {
        let mut catalog = Catalog::initial(Locale::En);
        catalog.turbines[0].price = Some(900_000.0);
        catalog.bases[0].price = Some(100_000.0);
        catalog.coatings[0].price_per_m2 = Some(10_000.0);
        catalog.turbines[0].includes_labor = true;
        catalog.turbines[0].labor_price = Some(333_333.0);
        let mut model = sample_warehouse();
        model.openings[0].note = "Key with the night guard".into();
        model.openings[0].photos = vec!["F01".into()];
        model.openings[1].origin = DataOrigin::Ai;
        model.openings[1].confidence = 0.3;
        model.questions = vec![Question { id: "Q1".into(), text: "Is the owner behind on rent?".into(), critical: false, answer: "Yes, two months".into(), resolved: true, message: None, internal: false }];
        let mut project = test_project();
        project.client = Client { name: "Textiles del Valle".into(), contact: "Marta Ruiz".into(), phone: "+57 300 555 0101".into(), email: "marta@textiles.example".into() };
        project.consent = Consent { granted: true, granted_by: "Marta Ruiz".into(), date: "2026-11-20".into(), method: "signed form".into(), note: "kept in the office".into() };
        project.location.city = "Cali".into();
        project.location.address = "Calle 15 # 23-40".into();
        let climate = city_climate("Cali", "now").unwrap();
        project.scenarios = generate_scenarios(&climate, None);
        project.climate = Some(climate);
        project.proposals = vec![
            Proposal {
                status: ProposalStatus::Final,
                title: "Turbines and paint".into(),
                roof_coating: Some(RoofCoatingUse { coating_id: "coating-thermal".into(), coverage: 1.0 }),
                supply_fans: vec![crate::domain::building::SupplyFan { id: "I1".into(), wall: crate::domain::building::WallId::D, position_m: 10.0, height_m: 2.5, diameter_cm: 60.0, flow_m3h: 8000.0, price: Some(777_777.0), labor_price: Some(555_555.0), model_id: None }],
                includes_labor: true,
                ..turbines(&model, "P1", 6)
            },
            turbines(&model, "P2", 10),
        ];
        project.normalize_proposals();
        let simulation = run(&project, &model, 1, &catalog, "now").unwrap();
        let report = build_report(ReportInput {
            branding: Branding { company_name: "Vientos SAS".into(), ..Default::default() },
            currency: "COP".into(),
            project,
            model: model.clone(),
            model_version: ModelVersion { version: 1, origin: ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() },
            model_versions: 1,
            photos: &[],
            catalog: &catalog,
            simulation,
            author: "Ana".into(),
            generated_at: "2026-11-26T10:00:00".into(),
        });
        (report, catalog, model)
    }

    fn share(include_prices: bool, include_options: bool) -> ShareOptions {
        ShareOptions { expires_in_days: 30, pin: None, include_prices, include_options, include_report: false, locale: Locale::Es }
    }

    #[test]
    fn a_link_shows_the_three_stages_and_their_prices_only_when_asked() {
        let (report, catalog, model) = report_and_catalog();
        let mut project = report.project.clone();
        let complete = project.proposals.iter().find(|p| p.id == "P2").unwrap().clone();
        let mut first = crate::engine::phases::first_phase(&model, &complete, 0.5, crate::domain::project::PhaseFocus::Spread);
        first.id = "P3".into();
        project.proposals.push(first);
        project.active_proposal_id = Some("P3".into());
        project.normalize_proposals();
        let simulation = run(&project, &model, 1, &catalog, "now").unwrap();
        let report = build_report(ReportInput {
            branding: Branding::default(),
            currency: "COP".into(),
            project,
            model: model.clone(),
            model_version: ModelVersion { version: 1, origin: ModelOrigin::Manual, note: String::new(), author: "ana".into(), created_at: "now".into() },
            model_versions: 1,
            photos: &[],
            catalog: &catalog,
            simulation,
            author: "Ana".into(),
            generated_at: "now".into(),
        });
        let priced = snapshot(&report, None, &catalog, &share(true, false), vec![]);
        let phases = priced.phases.as_ref().expect("phases");
        assert_eq!((phases.first.turbines, phases.second.turbines, phases.complete.turbines), (5, 5, 10));
        assert!(phases.complete.cost.is_some());
        // The page presents the whole project, not phase 1 alone.
        assert_eq!(priced.proposal.as_ref().map(|p| p.id.as_str()), Some("P2"));
        let bare = snapshot(&report, None, &catalog, &share(false, false), vec![]);
        let phases = bare.phases.as_ref().unwrap();
        assert!([&phases.first, &phases.second, &phases.complete].iter().all(|s| s.cost.is_none() && s.items.iter().all(|i| i.unit_price.is_none())));
        assert!(!serde_json::to_string(&bare).unwrap().contains("900000"));
    }

    #[test]
    fn the_snapshot_carries_results_and_nothing_private() {
        let (report, catalog, model) = report_and_catalog();
        let comparison = compare(&report.project, &model, &catalog).unwrap();
        let s = snapshot(&report, Some(&comparison), &catalog, &share(false, true), vec![files::FIELD_CURRENT.into()]);
        let text = serde_json::to_string(&s).unwrap();
        // Contact details, consent, address, notes, photo labels and the questions stay on the computer.
        for private in ["300 555", "marta@", "Marta Ruiz", "signed form", "Calle 15", "night guard", "F01", "behind on rent", "two months", "aiBudgetUsd", "consent"] {
            assert!(!text.contains(private), "the snapshot leaks «{private}»");
        }
        assert_eq!((s.project.client.as_str(), s.project.city.as_str(), s.branding.company_name.as_str()), ("Textiles del Valle", "Cali", "Vientos SAS"));
        assert_eq!((s.schema_version, s.locale, s.design_scenario_id.as_deref(), s.files.len()), (SNAPSHOT_SCHEMA_VERSION, Locale::Es, Some("mean-wind"), 1));
        // What the page draws: the building, the open proposal with its catalog data, and every result.
        assert!(s.model.questions.is_empty() && s.model.openings.iter().all(|o| o.confidence == 1.0 && o.origin == DataOrigin::Advisor));
        assert_eq!((s.current.len(), s.proposed.as_ref().map(Vec::len), s.turbines.len()), (3, Some(3), 1));
        assert_eq!(s.proposal.as_ref().map(|p| (p.id.as_str(), p.total_turbines(), p.roof_coating.is_some())), Some(("P1", 6, true)));
        assert!(s.proposed.as_ref().unwrap()[1].roof.outer_surface_temp_c < s.current[1].roof.outer_surface_temp_c);
        // Without prices, none travels: not in the proposal, not in the catalog data, not in the options.
        let details = s.proposal_details.as_ref().unwrap();
        assert!(details.cost.is_none() && details.groups[0].price.is_none() && details.groups[0].base.as_ref().unwrap().price.is_none() && details.coating.as_ref().unwrap().price_per_m2.is_none());
        assert!(s.turbines[0].price.is_none() && !s.prices_included && !text.contains("900000"));
        // The supply fans travel with their place and flow, not with the price the advisor quoted.
        assert_eq!((details.supply_fans.len(), details.supply_fans[0].price, details.supply_fans[0].flow_m3h), (1, None, 8000.0));
        assert!(!text.contains("777777"));
        // Labour is part of the prices: neither its figures nor whether it is quoted.
        assert!(details.labor.is_none() && !s.proposal.as_ref().unwrap().includes_labor && !text.contains("333333") && !text.contains("555555") && !text.contains("\"includesLabor\":true"));
        let options = s.options.as_ref().unwrap();
        assert_eq!(options.len(), 2);
        assert_eq!((options[0].title.as_str(), options[0].status, options[0].coating.as_deref(), options[0].turbines[0].quantity), ("Turbines and paint", ProposalStatus::Final, Some("Thermal roof paint"), 6));
        assert_eq!((options[0].supply_fans, options[0].supply_flow_m3h, options[1].supply_fans), (1, 8000.0, 0));
        assert!(options.iter().all(|o| o.cost.is_none() && o.ach.is_some() && o.indoor_temp_c.is_some()));
        assert!(options[0].roof_surface_temp_c.unwrap() < options[1].roof_surface_temp_c.unwrap());
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!((&v["schemaVersion"], &v["project"]["use"], &v["proposalDetails"]["status"], &v["options"][0]["coatingAreaM2"].is_number()), (&serde_json::json!(1), &serde_json::json!("warehouse"), &serde_json::json!("final"), &true));
    }

    #[test]
    fn prices_and_options_travel_only_when_asked() {
        let (report, catalog, model) = report_and_catalog();
        let comparison = compare(&report.project, &model, &catalog).unwrap();
        let priced = snapshot(&report, Some(&comparison), &catalog, &share(true, true), vec![]);
        let details = priced.proposal_details.as_ref().unwrap();
        assert!(details.cost.unwrap() > 6_000_000.0 && details.groups[0].price == Some(900_000.0) && priced.turbines[0].price == Some(900_000.0) && priced.prices_included);
        assert_eq!(details.supply_fans[0].price, Some(777_777.0));
        assert_eq!(details.labor.as_ref().unwrap().items.iter().map(|i| i.unit_price).collect::<Vec<_>>(), vec![Some(333_333.0), Some(555_555.0)]);
        assert_eq!(priced.options.as_ref().unwrap().iter().map(|o| o.includes_labor).collect::<Vec<_>>(), vec![true, false]);
        assert!(priced.options.as_ref().unwrap().iter().all(|o| o.cost.is_some()));
        // The other proposals stay out unless the advisor includes them.
        let alone = snapshot(&report, Some(&comparison), &catalog, &share(true, false), vec![]);
        assert!(alone.options.is_none() && alone.proposal.is_some());
        assert!(!serde_json::to_string(&alone).unwrap().contains("\"P2\""));
    }

    #[test]
    fn files_are_checked_before_they_are_sent() {
        let jpeg = [0xFFu8, 0xD8, 0xFF, 0xE0, 1, 2, 3];
        let url = format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg));
        let f = preview(&url).unwrap();
        assert_eq!((f.name, f.content_type, f.bytes.as_slice()), (files::PREVIEW, "image/jpeg", &jpeg[..]));
        for bad in ["data:image/png;base64,AAAA", "data:image/jpeg;base64,@@@", "data:image/jpeg;base64,AAAA", "plain text"] {
            assert_eq!(preview(bad).unwrap_err().key(), keys::ERROR_SHARE_PREVIEW_INVALID, "{bad}");
        }
        let e = file(files::REPORT, "application/pdf", vec![0; MAX_FILE_BYTES + 1]).unwrap_err();
        assert_eq!((e.key(), e.message.params["file"].as_str(), e.message.params["limit"].as_f64()), (keys::ERROR_SHARE_FILE_TOO_LARGE, Some("report.pdf"), Some(4.0)));
    }
}
