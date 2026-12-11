import type { Prop } from './types';

/**
 * Street furniture a car can knock over (poles, signal masts, hydrants, bins, mailboxes), and the
 * ones knocked over so far this session: prop id -> the direction it fell (world angle).
 */
export const BREAKABLE = new Set<Prop['type']>(['streetlight', 'traffic_light', 'stop_sign', 'hydrant', 'power_pole', 'parking_light', 'mailbox', 'bin']);
export const knocked = new Map<string, number>();
