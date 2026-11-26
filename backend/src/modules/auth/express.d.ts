import type { Session } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      auth?: {
        accountId: string;
        username: string;
        session: Session;
      };
    }
  }
}

export {};
