// Some sessions are billed to an Anthropic Console API key instead of a Pro/Max
// plan. Nothing detects that: the user opts in per session with
// CCSTATUSLINE_BILLING=api, so one layout serves both kinds of session. In API
// mode the plan-usage widgets render nothing (no OAuth usage fetch is made) and
// money is shown instead.
export const BILLING_ENV_VAR = 'CCSTATUSLINE_BILLING';

export function isApiBilling(env: NodeJS.ProcessEnv = process.env): boolean {
    return env[BILLING_ENV_VAR]?.trim().toLowerCase() === 'api';
}
