//! AI models and prices, usage records and the state of a reconstruction job.

use super::message::{keys, AppError, AppErrorJson, AppResult};
use serde::{Deserialize, Serialize};

pub const DEFAULT_AI_MODEL: &str = "claude-opus-5-5";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiModel {
    pub id: &'static str,
    pub name: &'static str,
    /// US dollars per million tokens.
    pub input_usd_per_m_tok: f64,
    pub output_usd_per_m_tok: f64,
}

/// Models the admin can choose from, with their published price.
pub fn ai_models() -> Vec<AiModel> {
    vec![
        AiModel { id: "claude-opus-5-5", name: "Claude Opus 5.5", input_usd_per_m_tok: 4.0, output_usd_per_m_tok: 20.0 },
        AiModel { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", input_usd_per_m_tok: 2.0, output_usd_per_m_tok: 10.0 },
        AiModel { id: "claude-fable-5-2", name: "Claude Fable 5.2", input_usd_per_m_tok: 8.0, output_usd_per_m_tok: 40.0 },
    ]
}

pub fn ai_model(id: &str) -> AppResult<AiModel> {
    ai_models().into_iter().find(|m| m.id == id).ok_or_else(|| AppError::validation(keys::ERROR_AI_UNSUPPORTED_MODEL).with("model", id))
}

pub fn cost_usd(model: &str, input_tokens: u64, output_tokens: u64) -> f64 {
    let m = ai_model(model).unwrap_or_else(|_| ai_models().remove(0));
    (input_tokens as f64 * m.input_usd_per_m_tok + output_tokens as f64 * m.output_usd_per_m_tok) / 1e6
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UsageStage {
    PhotoAnalysis,
    Fusion,
}

impl UsageStage {
    pub fn as_str(self) -> &'static str {
        match self {
            UsageStage::PhotoAnalysis => "photo_analysis",
            UsageStage::Fusion => "fusion",
        }
    }

    pub fn parse(s: &str) -> Self {
        if s == "fusion" {
            UsageStage::Fusion
        } else {
            UsageStage::PhotoAnalysis
        }
    }
}

/// One billed call. Testing a credential spends no tokens and is not recorded.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiUsage {
    #[serde(default)]
    pub id: i64,
    pub project_id: String,
    pub date: String,
    pub model: String,
    pub stage: UsageStage,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cost_usd: f64,
    pub request_id: String,
    /// Photo label or photo count, plus `fallback` when the fallback model
    /// answered (the cost is then approximate).
    #[serde(default)]
    pub note: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MonthUsage {
    /// `YYYY-MM`.
    pub month: String,
    pub cost_usd: f64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub calls: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectUsage {
    pub project_id: String,
    /// `None` when the project was deleted.
    pub name: Option<String>,
    pub cost_usd: f64,
    pub calls: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageSummary {
    pub records: Vec<ApiUsage>,
    pub by_month: Vec<MonthUsage>,
    pub by_project: Vec<ProjectUsage>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    pub model: String,
    pub photos: u32,
    pub photos_to_analyze: u32,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cost_usd: f64,
    pub spent_usd: f64,
    pub budget_usd: f64,
    pub exceeds_budget: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum JobStage {
    #[default]
    #[serde(rename = "")]
    Idle,
    #[serde(rename = "analysis")]
    Analysis,
    #[serde(rename = "fusion")]
    Fusion,
    #[serde(rename = "validation")]
    Validation,
    #[serde(rename = "done")]
    Done,
    #[serde(rename = "error")]
    Error,
}

/// Progress of a reconstruction running in the background.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JobState {
    pub active: bool,
    pub stage: JobStage,
    pub done: u32,
    pub total: u32,
    /// Label of the last photo analysed, for the progress line.
    pub last_photo: String,
    pub error: Option<AppErrorJson>,
    /// Model version created on success.
    pub version: Option<i64>,
    /// The AI's one-paragraph summary of the building.
    pub summary: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cost_follows_the_price_table() {
        // Estimate of the design document: 174,000 input tokens and 16,000 output tokens.
        assert!((cost_usd("claude-sonnet-5-5", 174_000, 16_000) - 0.508).abs() < 1e-9);
        assert!((cost_usd("claude-opus-5-5", 174_000, 16_000) - 1.016).abs() < 1e-9);
        assert!((cost_usd("claude-fable-5-2", 174_000, 16_000) - 2.032).abs() < 1e-9);
    }

    #[test]
    fn job_state_and_usage_serialize_with_the_contract_names() {
        let v = serde_json::to_value(JobState::default()).unwrap();
        assert_eq!(v["stage"], "");
        assert_eq!(v["lastPhoto"], "");
        assert!(v["error"].is_null() && v["version"].is_null());
        assert_eq!(serde_json::to_value(JobStage::Done).unwrap(), "done");
        assert_eq!(serde_json::to_value(UsageStage::PhotoAnalysis).unwrap(), "photo_analysis");
        assert_eq!(serde_json::to_value(&ai_models()[0]).unwrap()["inputUsdPerMTok"], 4.0);
        assert_eq!(ai_model("gpt-9").unwrap_err().key(), keys::ERROR_AI_UNSUPPORTED_MODEL);
    }
}
