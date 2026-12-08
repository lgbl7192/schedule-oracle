import { handleWebApiRequest } from '../lib/web-api.mjs';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request) {
  return handleWebApiRequest(request);
}

export async function POST(request) {
  return handleWebApiRequest(request);
}

export async function PATCH(request) {
  return handleWebApiRequest(request);
}
