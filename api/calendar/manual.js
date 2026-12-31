import { handleManual } from '../../server/calendar.js';

const handler = (request) => handleManual(request, process.env);

export const GET = handler;
export const PUT = handler;
