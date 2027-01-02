import type { components } from './api'

type S = components['schemas']
export type Me = S['MeOut']
export type Session = S['SessionOut']
export type Project = S['ProjectOut']
export type Role = S['Role']
export type Service = S['ServiceOut']
export type Topology = S['TopologyOut']
export type Log = S['LogOut']
export type LogPage = S['Page_LogOut_']
export type LogGroup = S['LogGroupOut']
export type Overview = S['OverviewOut']
export type Totals = S['Totals']
export type Point = S['Point']
export type Series = S['SeriesOut']
export type Endpoint = S['EndpointOut']
export type AppEvent = S['EventOut']
export type Anomaly = S['AnomalyOut']
export type Incident = S['IncidentOut']
export type IncidentDetail = S['IncidentDetail']
export type IncidentEvent = S['IncidentEventOut']
export type Similar = S['SimilarOut']
export type Member = S['MemberOut']
export type ApiKey = S['ApiKeyOut']
export type ApiKeyCreated = S['ApiKeyCreated']
export type Memory = S['MemoryOut']
export type Heatmap = S['HeatmapOut']
export type Pipeline = S['PipelineOut']
export type DetectorQuality = S['DetectorQuality']
export type SignIn = S['SignInOut']
export type Audit = S['AuditOut']
export type Severity = Incident['severity']
export type Status = Incident['status']
export type Level = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL'

/** Evidence and results are stored as JSON, so their shape is described here.
 *  See backend/app/ai/evidence.py, fallback.py and schemas/investigation.py. */
interface Base {
  id: string
}
export type EvidenceItem = Base &
  (
    | {
        kind: 'metric'
        service: string
        metric: string
        abnormal: boolean
        before: number | null
        during: number | null
        deviation_score?: number
        first_seen?: string
        last_seen?: string
        method?: string
      }
    | {
        kind: 'log'
        service: string
        level: Level
        template: string
        example: string | null
        count: number
        count_in_previous_period: number
        first_seen: string
        last_seen: string
        log_group_id: string
      }
    | {
        kind: 'deployment'
        service: string
        version: string
        commit: string | null
        description: string | null
        at: string
        minutes_before_detection: number
      }
    | { kind: 'dependency'; caller: string; callee: string }
    | {
        kind: 'history'
        title: string
        occurred_at: string
        confirmed_cause: string
        resolution: string
        similarity: number
        sample: boolean
      }
  )
export interface Evidence {
  window: { start: string; end: string }
  items: EvidenceItem[]
  items_dropped: number
  simulated: boolean
}
export interface Claim {
  statement: string
  evidence_ids: string[]
}
export interface Hypothesis {
  outcome: 'hypothesis' | 'insufficient_evidence'
  summary: string
  probable_cause: Claim | null
  supporting_evidence: Claim[]
  affected_services: string[]
  potential_impact: Claim | null
  investigation_steps: string[]
  remediation: { action: string; risk: string }[]
  similar_cases: { evidence_id: string; similarity: string; difference: string }[]
  confidence: 'low' | 'medium' | 'high'
  confidence_reason: string
  missing_evidence: string[]
}
export interface EvidenceReport {
  timeline: { at: string; text: string; evidence_ids: string[] }[]
  affected_services: string[]
  deepest_affected: string[]
  normal_services: string[]
  new_errors: string[]
  similar_cases: string[]
}
export type InvestigationSummary = Omit<S['InvestigationOut'], 'evidence' | 'result'> & {
  evidence: { count: number }
  result: { outcome?: string; confidence?: string; statement?: string }
}
export type Investigation = Omit<S['InvestigationOut'], 'evidence' | 'result' | 'mode'> & {
  evidence: Evidence | null
} & (
    | { mode: 'ai'; result: Hypothesis }
    | { mode: 'evidence_only'; result: EvidenceReport }
    | { mode: null; result: null }
  )
