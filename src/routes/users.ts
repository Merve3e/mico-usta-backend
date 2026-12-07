
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";

const router = Router();

interface AuthRequest extends Request {
  userId?: string;
}

function kimlikDogrula(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const header = req.headers.authorization;

    if (!header?.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        data: null,
        error: { message: "Oturum gerekli." },
      });
    }

    const token = header.slice(7);
    const secret = process.env.JWT_SECRET;

    if (!secret) {
      throw new Error("JWT_SECRET tanımlı değil.");
    }

    const decoded = jwt.verify(token, secret) as jwt.JwtPayload;

    if (typeof decoded.sub !== "string") {
      return res.status(401).json({
        success: false,
        data: null,
        error: { message: "Geçersiz oturum." },
      });
    }

    req.userId = decoded.sub;
    next();
  } catch {
    return res.status(401).json({
      success: false,
      data: null,
      error: { message: "Oturum doğrulanamadı." },
    });
  }
}

router.get("/me", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT
        id,
        full_name,
        email,
        phone,
        role,
        profile_image_url,
        sms_notifications_enabled,
        email_notifications_enabled,
        calendar_digest_enabled,
        preferred_language
       FROM users
       WHERE id = $1 AND is_active = TRUE
       LIMIT 1`,
      [req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        data: null,
        error: { message: "Kullanıcı bulunamadı." },
      });
    }

    const user = result.rows[0];

    return res.json({
      success: true,
      data: {
        id: user.id,
        fullName: user.full_name ?? "",
        phoneNumber: user.phone,
        phoneNumberVerified: true,
        email: user.email,
        emailVerified: false,
        role: user.role,
        avatarAssetId: null,
        avatarUrl: user.profile_image_url,
        isProfileComplete: Boolean(user.full_name),
        smsNotificationsEnabled: user.sms_notifications_enabled,
        emailNotificationsEnabled: user.email_notifications_enabled,
        preferredLanguage: user.preferred_language,
        calendarDigestEnabled: user.calendar_digest_enabled,
      },
      error: null,
    });
  } catch (error) {
    console.error("PROFİL GETİRME HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Profil bilgileri getirilemedi." },
    });
  }
});

router.put("/me", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    const {
      fullName,
      smsNotificationsEnabled,
      emailNotificationsEnabled,
      preferredLanguage,
      calendarDigestEnabled,
    } = req.body;

    if (
      typeof fullName !== "string" ||
      fullName.trim().length < 2 ||
      typeof smsNotificationsEnabled !== "boolean" ||
      typeof emailNotificationsEnabled !== "boolean" ||
      typeof calendarDigestEnabled !== "boolean" ||
      !["Turkish", "English"].includes(preferredLanguage)
    ) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Profil bilgileri geçersiz." },
      });
    }

    const result = await pool.query(
      `UPDATE users
       SET
         full_name = $1,
         sms_notifications_enabled = $2,
         email_notifications_enabled = $3,
         preferred_language = $4,
         calendar_digest_enabled = $5,
         updated_at = NOW()
       WHERE id = $6 AND is_active = TRUE
       RETURNING
         id,
         full_name,
         email,
         phone,
         role,
         profile_image_url,
         sms_notifications_enabled,
         email_notifications_enabled,
         calendar_digest_enabled,
         preferred_language`,
      [
        fullName.trim(),
        smsNotificationsEnabled,
        emailNotificationsEnabled,
        preferredLanguage,
        calendarDigestEnabled,
        req.userId,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        data: null,
        error: { message: "Kullanıcı bulunamadı." },
      });
    }

    const user = result.rows[0];

    return res.json({
      success: true,
      data: {
        id: user.id,
        fullName: user.full_name ?? "",
        phoneNumber: user.phone,
        phoneNumberVerified: true,
        email: user.email,
        emailVerified: false,
        role: user.role,
        avatarAssetId: null,
        avatarUrl: user.profile_image_url,
        isProfileComplete: Boolean(user.full_name),
        smsNotificationsEnabled: user.sms_notifications_enabled,
        emailNotificationsEnabled: user.email_notifications_enabled,
        preferredLanguage: user.preferred_language,
        calendarDigestEnabled: user.calendar_digest_enabled,
      },
      error: null,
    });
  } catch (error) {
    console.error("PROFİL GÜNCELLEME HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Profil güncellenemedi." },
    });
  }
});

export default router;
