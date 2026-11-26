// GET /api/onboarding, POST /api/onboarding/{step,consent,upload,remove,submit}. Signed in and email-verified only.
import { handleOnboarding } from '../../../../lib/server/http.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handle(request, { params }) {
  const { action } = await params;
  return handleOnboarding((action || []).join('/'), request);
}
export { handle as GET, handle as POST };
