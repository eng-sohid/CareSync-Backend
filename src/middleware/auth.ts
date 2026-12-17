import type { Request, Response, NextFunction } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";

let jwks: ReturnType<typeof createRemoteJWKSet>;

export const requireRole =
  (...roles: string[]) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return void res.status(401).json({ message: "Please login" });
    try {
      const url = process.env.CLIENT_URL!;
      jwks ??= createRemoteJWKSet(new URL(`${url}/api/auth/jwks`));
      const { payload } = await jwtVerify(token, jwks, {
        issuer: url,
        audience: url,
      });
      if (!roles.includes(String(payload.role)))
        return void res.status(403).json({ message: "Access denied" });
      res.locals.user = payload;
      next();
    } catch {
      res.status(401).json({ message: "Invalid or expired token" });
    }
  };
