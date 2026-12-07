
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";

const router = Router();

interface AuthRequest extends Request {
  userId?: string;
  userRole?: string;
}

function kimlikDogrula(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        data: null,
        error: { message: "Oturum açmanız gerekiyor." },
      });
    }

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "JWT_SECRET tanımlanmamış." },
      });
    }

    const decoded = jwt.verify(authorization.slice(7), secret) as {
      sub: string;
      role: string;
    };

    req.userId = decoded.sub;
    req.userRole = decoded.role;

    return next();
  } catch {
    return res.status(401).json({
      success: false,
      data: null,
      error: { message: "Geçersiz veya süresi dolmuş oturum." },
    });
  }
}

// AÇIKLAMADAN MÜŞTERİ VE KONUM NOTLARINI AYIR
function notlariAyir(aciklama: string | null) {
  let customerNote: string | null = null;
  let locationNote: string | null = null;

  if (!aciklama) {
    return { customerNote, locationNote };
  }

  const satirlar = aciklama.split("\n");

  for (const satir of satirlar) {
    if (satir.startsWith("Müşteri açıklaması:")) {
      customerNote = satir.replace("Müşteri açıklaması:", "").trim() || null;
    } else if (satir.startsWith("Konum notu:")) {
      locationNote = satir.replace("Konum notu:", "").trim() || null;
    }
  }

  return { customerNote, locationNote };
}

// TALEPLERİ LİSTELE
router.get("/", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== "Customer") {
      return res.status(403).json({
        success: false,
        data: null,
        error: { message: "Bu işlem müşteri hesabı gerektirir." },
      });
    }

    const scope = String(req.query.scope || "Active");

    if (scope !== "Active" && scope !== "Past") {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Geçersiz talep kapsamı." },
      });
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number(req.query.pageSize) || 50)
    );

    const statuses =
      scope === "Past"
        ? ["Completed", "Cancelled"]
        : ["PendingPayment", "Requested", "Quoted", "Approved", "Started"];

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM service_requests sr
       WHERE sr.customer_id = $1
       AND sr.status = ANY($2::varchar[])`,
      [req.userId, statuses]
    );

    const totalCount = countResult.rows[0].total;

    const result = await pool.query(
      `SELECT
          sr.id,
          sr.status,
          sr.created_at,
          sr.appointment_date,
          s.name AS service_name,
          c.name AS category_name,
          m.name AS marina_name,
          s.currency,
          b.name AS boat_name,
          q.amount AS quoted_total_amount,
          u.full_name AS technician_name
       FROM service_requests sr
       LEFT JOIN services s ON s.id = sr.service_id
       LEFT JOIN categories c ON c.id = sr.category_id
       LEFT JOIN marinas m ON m.id = sr.marina_id
       LEFT JOIN boats b ON b.id = sr.boat_id
       LEFT JOIN LATERAL (
          SELECT amount, technician_id
          FROM quotes
          WHERE request_id = sr.id
          ORDER BY created_at DESC
          LIMIT 1
       ) q ON TRUE
       LEFT JOIN users u ON u.id = q.technician_id
       WHERE sr.customer_id = $1
       AND sr.status = ANY($2::varchar[])
       ORDER BY sr.created_at DESC
       LIMIT $3 OFFSET $4`,
      [req.userId, statuses, pageSize, (page - 1) * pageSize]
    );

    const items = result.rows.map((row) => ({
      id: row.id,
      code: `TALEP-${String(row.id).slice(0, 8).toUpperCase()}`,
      status: row.status,
      serviceNameSnapshot:
        row.service_name || row.category_name || "Hizmet",
      boatNameSnapshot: row.boat_name || null,
      marinaNameSnapshot: row.marina_name || null,
      appointmentDate: row.appointment_date || row.created_at,
      inspectionFeeTotal: 0,
      quotedTotalAmount:
        row.quoted_total_amount === null
          ? null
          : Number(row.quoted_total_amount),
      currency: row.currency || "TRY",
      assignedTechnicianName: row.technician_name || null,
      createdAt: row.created_at,
      serviceChargeDue: false,
      assignmentPendingUntil: null,
    }));

    return res.json({
      success: true,
      data: {
        items,
        page,
        pageSize,
        totalCount,
        totalPages: Math.ceil(totalCount / pageSize),
      },
      error: null,
    });
  } catch (error) {
    console.error("TALEP LİSTELEME HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Talepler yüklenirken bir hata oluştu." },
    });
  }
});

// TEK TALEBİN DETAYINI GETİR
router.get("/:id", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    if (req.userRole !== "Customer") {
      return res.status(403).json({
        success: false,
        data: null,
        error: { message: "Bu işlem müşteri hesabı gerektirir." },
      });
    }

    const talepId = req.params.id;

    // Talebin yalnızca giriş yapan müşteriye ait olmasını sağla.
    const result = await pool.query(
      `SELECT
          sr.id,
          sr.status,
          sr.created_at,
          sr.appointment_date,
          sr.description,
          sr.address,
          s.name AS service_name,
          s.currency,
          c.name AS category_name,
          m.name AS marina_name,
          b.name AS boat_name,
          q.amount AS quoted_amount,
          q.description AS quote_note,
          u.full_name AS technician_name
       FROM service_requests sr
       LEFT JOIN services s ON s.id = sr.service_id
       LEFT JOIN categories c ON c.id = sr.category_id
       LEFT JOIN marinas m ON m.id = sr.marina_id
       LEFT JOIN boats b ON b.id = sr.boat_id
       LEFT JOIN LATERAL (
          SELECT amount, description, technician_id
          FROM quotes
          WHERE request_id = sr.id
          ORDER BY created_at DESC
          LIMIT 1
       ) q ON TRUE
       LEFT JOIN users u ON u.id = q.technician_id
       WHERE sr.id = $1
         AND sr.customer_id = $2
       LIMIT 1`,
      [talepId, req.userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        data: null,
        error: { message: "Talep bulunamadı." },
      });
    }

    const row = result.rows[0];

    // Talebin işlem geçmişini getir.
    const logResult = await pool.query(
      `SELECT
          l.id,
          l.description,
          l.created_at,
          l.user_id,
          u.full_name AS author_name
       FROM service_request_logs l
       LEFT JOIN users u ON u.id = l.user_id
       WHERE l.request_id = $1
       ORDER BY l.created_at ASC`,
      [talepId]
    );

    const logs = logResult.rows.map((log) => ({
      id: log.id,
      description: log.description || "",
      loggedAt: log.created_at,
      authorName: log.author_name || null,
      isSystemGenerated: log.user_id === null,
      assets: [],
    }));

    const notlar = notlariAyir(row.description);

    const talep = {
      id: row.id,
      code: `TALEP-${String(row.id).slice(0, 8).toUpperCase()}`,
      status: row.status,
      serviceNameSnapshot:
        row.service_name || row.category_name || "Hizmet",
      boatNameSnapshot: row.boat_name || null,
      marinaNameSnapshot: row.marina_name || null,
      appointmentDate: row.appointment_date || row.created_at,
      inspectionFeeTotal: 0,
      quotedTotalAmount:
        row.quoted_amount === null ? null : Number(row.quoted_amount),
      currency: row.currency || "TRY",
      assignedTechnicianName: row.technician_name || null,
      createdAt: row.created_at,
      serviceChargeDue: false,
      assignmentPendingUntil: null,

      customerNote: notlar.customerNote,
      locationNote: notlar.locationNote,
      quoteNote: row.quote_note || null,
      quotedAmount:
        row.quoted_amount === null ? null : Number(row.quoted_amount),
      cancellationReason: null,

      // Fotoğraf yükleme altyapısı henüz bu talep akışına bağlanmadı.
      attachments: [],

      // Randevu değişikliği kayıt altyapısı henüz bağlanmadı.
      pendingAppointmentChange: null,

      timeline: [
        {
          status: row.status,
          fromStatus: null,
          changedAt: row.created_at,
          changedByName: null,
          isSystemGenerated: true,
          note: "Hizmet talebi oluşturuldu.",
          logs,
        },
      ],
    };

    return res.json({
      success: true,
      data: talep,
      error: null,
    });
  } catch (error) {
    console.error("TALEP DETAYI HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Talep detayı yüklenirken bir hata oluştu." },
    });
  }
});

// YENİ TALEP OLUŞTUR
router.post("/", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  const client = await pool.connect();

  try {
    if (req.userRole !== "Customer") {
      return res.status(403).json({
        success: false,
        data: null,
        error: { message: "Bu işlem müşteri hesabı gerektirir." },
      });
    }

    const {
      serviceCategoryId,
      boatId,
      marinaId,
      appointmentDate,
      locationNote,
      customerNote,
    } = req.body || {};

    if (!serviceCategoryId || !boatId || !marinaId || !appointmentDate) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Kategori, tekne, marina ve randevu günü zorunludur." },
      });
    }

    const tarih = new Date(appointmentDate);

    if (Number.isNaN(tarih.getTime())) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Geçersiz randevu tarihi." },
      });
    }

    await client.query("BEGIN");

    const kategori = await client.query(
      `SELECT id, name
       FROM categories
       WHERE id = $1 AND is_active = TRUE`,
      [serviceCategoryId]
    );

    if (kategori.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Seçilen kategori bulunamadı veya aktif değil." },
      });
    }

    const tekne = await client.query(
      `SELECT id
       FROM boats
       WHERE id = $1 AND user_id = $2 AND is_active = TRUE`,
      [boatId, req.userId]
    );

    if (tekne.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Seçilen tekne bulunamadı." },
      });
    }

    const marina = await client.query(
      `SELECT id, address
       FROM marinas
       WHERE id = $1`,
      [marinaId]
    );

    if (marina.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Seçilen marina bulunamadı." },
      });
    }

    const aciklama = [
      customerNote ? `Müşteri açıklaması: ${String(customerNote).trim()}` : "",
      locationNote ? `Konum notu: ${String(locationNote).trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const result = await client.query(
      `INSERT INTO service_requests (
         customer_id,
         boat_id,
         service_id,
         category_id,
         marina_id,
         description,
         status,
         requested_date,
         appointment_date,
         address,
         created_at,
         updated_at
       )
       VALUES (
         $1, $2, NULL, $3, $4, $5,
         'Requested', NOW(), $6, $7, NOW(), NOW()
       )
       RETURNING id, boat_id`,
      [
        req.userId,
        boatId,
        serviceCategoryId,
        marinaId,
        aciklama || null,
        tarih,
        marina.rows[0].address || null,
      ]
    );

    await client.query("COMMIT");

    console.log("YENİ HİZMET TALEBİ OLUŞTURULDU:", result.rows[0].id);

    return res.status(201).json({
      success: true,
      data: {
        serviceRequestId: result.rows[0].id,
        paymentId: null,
        htmlContent: null,
        boatId: result.rows[0].boat_id,
      },
      error: null,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("TALEP OLUŞTURMA HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Talep oluşturulurken bir hata oluştu." },
    });
  } finally {
    client.release();
  }
});

export default router;
