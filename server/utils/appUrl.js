import { getServerEnv } from '../env.js';

/** The address of this deployment, for links that leave the app: e-mails, calendars and the answers of other services. */
export const appUrl = () => (getServerEnv('APP_URL') || 'https://team.sincommunity.in').replace(/\/$/, '');
