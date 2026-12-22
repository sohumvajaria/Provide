/**
 * The state the pipeline covers. Defaults to North Carolina; another state or city
 * runs the same pipeline by setting these environment variables.
 */
export const STATE = process.env.VOLUNTEER_STATE || 'NC';
export const STATE_NAME = process.env.VOLUNTEER_STATE_NAME || 'North Carolina';
export const TIMEZONE = process.env.VOLUNTEER_TIMEZONE || 'America/New_York';
