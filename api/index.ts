// Vercel Function entry. vercel.json rewrites every /api/* request here; the router lives in server/src.
import { handleRequest } from '../server/src/runtime.js';

export default {
  fetch(request: Request): Promise<Response> {
    return handleRequest(request);
  },
};
