export interface RecommendationDecision {
  decision_id: string;
  surface: 'home' | 'daily_mix' | 'discovery' | 'similar' | 'autoplay';
  recommendation_kind: string;
  generated_at: number;
  data_cutoff: number;
  algorithm_version: string;
  feature_version: string;
  configuration_version: string;
  seeds: string[];
  candidates: {
    entity_ref: string;
    retrieval_source: string;
    score: number | null;
    rank: number | null;
    selected: boolean;
    selection_probability?: number;
  }[];
  exploration: boolean;
  experiment?: string;
}
