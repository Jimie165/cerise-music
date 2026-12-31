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
  exploration: boolean;
  experiment?: string;
}
