import type { Principal } from "../modules/auth/auth.service.js";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      principal?: Principal;
    }
  }
}
