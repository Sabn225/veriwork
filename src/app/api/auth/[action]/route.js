// /api/auth/{signup,login,logout,verify-email,resend-code,forgot,reset,password,delete} (POST) and /api/auth/session (GET).
// All behaviour is in lib/server; this file only connects it to Next.js.
import { handleAuth, handleSession } from '../../../../lib/server/http.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const { action } = await params;
  return action === 'session' ? handleSession(request) : new Response(null, { status: 404 });
}

export async function POST(request, { params }) {
  const { action } = await params;
  return handleAuth(action, request);
}
