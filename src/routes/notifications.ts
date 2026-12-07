
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";

const router = Router();

interface AuthRequest extends Request {
  userId?: string;
}

// Kullanıcı oturumunu doğrula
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

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      throw new Error("JWT_SECRET tanımlı değil.");
    }

    console.log("BİLDİRİM: TOKEN DOĞRULAMASI BAŞLIYOR");
    const decoded = jwt.verify(
      header.slice(7),
      secret
    ) as jwt.JwtPayload;

    if (typeof decoded.sub !== "string") {
      return res.status(401).json({
        success: false,
        data: null,
        error: { message: "Geçersiz oturum." },
      });
    }

    req.userId = decoded.sub;
    console.log("BİLDİRİM: TOKEN DOĞRULANDI");
    next();
  } catch (error) {
    console.error("KİMLİK DOĞRULAMA HATASI:", error);

    return res.status(401).json({
      success: false,
      data: null,
      error: { message: "Oturum doğrulanamadı." },
    });
  }
}

// Bildirimleri listele
router.get(
  "/",
  (req, res, next) => {
    console.log("BİLDİRİM ROTASINA GİRİLDİ");
    next();
  },
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      console.log("BİLDİRİM LİSTELEME BAŞLADI", req.userId);

      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number(req.query.pageSize) || 50)
      );
      const offset = (page - 1) * pageSize;

      console.log("BİLDİRİM SORGUSU BAŞLIYOR");

      const result = await pool.query(
        `SELECT
           id,
           type,
           title,
           message AS body,
           NULL::uuid AS service_request_id,
           created_at,
           CASE
             WHEN read_at IS NOT NULL THEN read_at
             WHEN is_read = TRUE THEN created_at
             ELSE NULL
           END AS read_at
         FROM notifications
         WHERE user_id = $1
         ORDER BY created_at DESC NULLS LAST
         LIMIT $2 OFFSET $3`,
        [req.userId, pageSize, offset]
      );

      console.log(
        "BİLDİRİM SORGUSU TAMAMLANDI:",
        result.rows.length
      );

      const countResult = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM notifications
         WHERE user_id = $1`,
        [req.userId]
      );

      const totalCount = countResult.rows[0].total;

      return res.json({
        success: true,
        data: {
          items: result.rows.map((row) => ({
            id: row.id,
            type: row.type ?? "General",
            title: row.title,
            body: row.body,
            serviceRequestId: row.service_request_id,
            createdAt: row.created_at,
            readAt: row.read_at,
          })),
          page,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
        error: null,
      });
    } catch (error) {
      console.error("BİLDİRİMLERİ GETİRME HATASI:", error);

      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Bildirimler getirilemedi." },
      });
    }
  }
);

// Okunmamış bildirim sayısı
router.get(
  "/unread-count",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM notifications
         WHERE user_id = $1
           AND is_read IS NOT TRUE`,
        [req.userId]
      );

      return res.json({
        success: true,
        data: { count: result.rows[0].count },
        error: null,
      });
    } catch (error) {
      console.error("OKUNMAMIŞ BİLDİRİM SAYISI HATASI:", error);

      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Bildirim sayısı alınamadı." },
      });
    }
  }
);

// Tek bildirimi okundu yap
router.post(
  "/:id/read",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `UPDATE notifications
         SET is_read = TRUE,
             read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND user_id = $2
         RETURNING id, type, title, message, created_at, read_at`,
        [req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Bildirim bulunamadı." },
        });
      }

      const row = result.rows[0];

      return res.json({
        success: true,
        data: {
          id: row.id,
          type: row.type ?? "General",
          title: row.title,
          body: row.message,
          serviceRequestId: null,
          createdAt: row.created_at,
          readAt: row.read_at,
        },
        error: null,
      });
    } catch (error) {
      console.error("BİLDİRİM OKUNDU HATASI:", error);

      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Bildirim güncellenemedi." },
      });
    }
  }
);

// Tüm bildirimleri okundu yap
router.post(
  "/read-all",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `UPDATE notifications
         SET is_read = TRUE,
             read_at = COALESCE(read_at, NOW())
         WHERE user_id = $1
           AND is_read IS NOT TRUE`,
        [req.userId]
      );

      return res.json({
        success: true,
        data: { count: result.rowCount ?? 0 },
        error: null,
      });
    } catch (error) {
      console.error("TÜM BİLDİRİMLERİ OKUNDU YAPMA HATASI:", error);

      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Bildirimler güncellenemedi." },
      });
    }
  }
);

export default router;
