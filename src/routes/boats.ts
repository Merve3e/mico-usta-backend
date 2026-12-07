
import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";

console.log("BOATS ROUTES DOSYASI YÜKLENDİ");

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

function tekneDonustur(boat: any) {
  return {
    id: boat.id,
    name: boat.name,
    manufacturer: boat.brand,
    model: boat.model,
    productionYear: boat.year,
    lengthInMeters:
      boat.length === null ? null : Number(boat.length),
    engineManufacturer: null,
    engineModel: null,
    homeMarinaId: null,
    homeMarinaName: null,
    berthNumber: null,
    photoAssetId: null,
    photoUrl: boat.photo_url ?? null,
    thumbnailUrl: boat.photo_url ?? null,
    isPrimary: Boolean(boat.is_primary),
    isActive: boat.is_active !== false,
    engineHours:
      boat.engine_hours === null ||
      boat.engine_hours === undefined
        ? null
        : { hours: Number(boat.engine_hours) },
  };
}

// Teknenin giriş yapan kullanıcıya ait olduğunu kontrol et.
async function tekneSahibiMi(tekneId: string, userId: string) {
  const result = await pool.query(
    `SELECT id
     FROM boats
     WHERE id = $1
       AND user_id = $2
       AND is_active = TRUE`,
    [tekneId, userId]
  );

  return result.rows.length > 0;
}

// Sayfalama
function sayfalama(req: Request) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number(req.query.pageSize) || 50)
  );

  return {
    page,
    pageSize,
    offset: (page - 1) * pageSize,
  };
}

// --------------------------------------------------
// TEKNELER
// --------------------------------------------------

// Kullanıcının teknelerini listele
router.get("/", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query(
      `SELECT
         b.*,
         p.photo_url,
         (
           SELECT eh.hours
           FROM engine_hours eh
           WHERE eh.boat_id = b.id
           ORDER BY eh.recorded_at DESC NULLS LAST, eh.id DESC
           LIMIT 1
         ) AS engine_hours
       FROM boats b
       LEFT JOIN LATERAL (
         SELECT photo_url
         FROM boat_photos
         WHERE boat_id = b.id
         ORDER BY is_cover DESC NULLS LAST, created_at DESC
         LIMIT 1
       ) p ON TRUE
       WHERE b.user_id = $1
         AND b.is_active = TRUE
       ORDER BY b.created_at DESC`,
      [req.userId]
    );

    return res.json({
      success: true,
      data: result.rows.map(tekneDonustur),
      error: null,
    });
  } catch (error) {
    console.error("TEKNELER GETİRİLEMEDİ:", error);
    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Tekneler getirilemedi." },
    });
  }
});

// Yeni tekne oluştur
router.post("/", kimlikDogrula, async (req: AuthRequest, res: Response) => {
  try {
    const {
      name,
      manufacturer,
      model,
      productionYear,
      lengthInMeters,
      isPrimary,
    } = req.body;

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Tekne adı zorunludur." },
      });
    }

    const result = await pool.query(
      `INSERT INTO boats
       (
         id, user_id, name, brand, model,
         year, length, is_primary, is_active,
         created_at, updated_at
       )
       VALUES
       (
         gen_random_uuid(), $1, $2, $3, $4,
         $5, $6, $7, TRUE, NOW(), NOW()
       )
       RETURNING *`,
      [
        req.userId,
        name.trim(),
        manufacturer ?? null,
        model ?? null,
        productionYear ?? null,
        lengthInMeters ?? null,
        isPrimary === true,
      ]
    );

    return res.status(201).json({
      success: true,
      data: tekneDonustur(result.rows[0]),
      error: null,
    });
  } catch (error) {
    console.error("TEKNE OLUŞTURULAMADI:", error);
    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Tekne oluşturulamadı." },
    });
  }
});

// --------------------------------------------------
// MOTOR SAATİ
// --------------------------------------------------

// Motor saati geçmişi
router.get(
  "/:id/engine-hours",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const { page, pageSize, offset } = sayfalama(req);

      const result = await pool.query(
        `SELECT
           id,
           hours,
           hours - LAG(hours) OVER (
             ORDER BY recorded_at ASC, id ASC
           ) AS change,
           recorded_at,
           recorded_by_owner
         FROM engine_hours
         WHERE boat_id = $1
         ORDER BY recorded_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [tekneId, pageSize, offset]
      );

      const count = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM engine_hours
         WHERE boat_id = $1`,
        [tekneId]
      );

      const totalCount = count.rows[0].total;

      return res.json({
        success: true,
        data: {
          items: result.rows.map((row) => ({
            id: row.id,
            hours: Number(row.hours),
            change: row.change === null ? null : Number(row.change),
            recordedAt: row.recorded_at,
            recordedByOwner: row.recorded_by_owner !== false,
            recordedByName: null,
            serviceRequestCode: null,
          })),
          page,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
        error: null,
      });
    } catch (error) {
      console.error("MOTOR SAATİ GEÇMİŞİ GETİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Motor saati geçmişi getirilemedi." },
      });
    }
  }
);

// Motor saati ekle
router.post(
  "/:id/engine-hours",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;
      const hours = Number(req.body.engineHours);

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      if (!Number.isFinite(hours) || hours < 0) {
        return res.status(400).json({
          success: false,
          data: null,
          error: { message: "Geçerli bir motor saati giriniz." },
        });
      }

      const previous = await pool.query(
        `SELECT hours
         FROM engine_hours
         WHERE boat_id = $1
         ORDER BY recorded_at DESC, id DESC
         LIMIT 1`,
        [tekneId]
      );

      if (
        previous.rows.length > 0 &&
        hours < Number(previous.rows[0].hours)
      ) {
        return res.status(400).json({
          success: false,
          data: null,
          error: { message: "Yeni motor saati önceki kayıttan düşük olamaz." },
        });
      }

      await pool.query(
        `INSERT INTO engine_hours
         (id, boat_id, hours, recorded_at, recorded_by_owner)
         VALUES (gen_random_uuid(), $1, $2, NOW(), TRUE)`,
        [tekneId, hours]
      );

      const boat = await pool.query(
        `SELECT
           b.*,
           p.photo_url,
           $2::numeric AS engine_hours
         FROM boats b
         LEFT JOIN LATERAL (
           SELECT photo_url
           FROM boat_photos
           WHERE boat_id = b.id
           ORDER BY is_cover DESC NULLS LAST, created_at DESC
           LIMIT 1
         ) p ON TRUE
         WHERE b.id = $1`,
        [tekneId, hours]
      );

      return res.status(201).json({
        success: true,
        data: tekneDonustur(boat.rows[0]),
        error: null,
      });
    } catch (error) {
      console.error("MOTOR SAATİ KAYDEDİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Motor saati kaydedilemedi." },
      });
    }
  }
);

// --------------------------------------------------
// SERVİS GEÇMİŞİ
// --------------------------------------------------

// Servis kayıtlarını listele
router.get(
  "/:id/service-records",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const { page, pageSize, offset } = sayfalama(req);

      const result = await pool.query(
        `SELECT *
         FROM service_records
         WHERE boat_id = $1
         ORDER BY service_date DESC, created_at DESC
         LIMIT $2 OFFSET $3`,
        [tekneId, pageSize, offset]
      );

      const count = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM service_records
         WHERE boat_id = $1`,
        [tekneId]
      );

      const totalCount = count.rows[0].total;

      return res.json({
        success: true,
        data: {
          items: result.rows.map((row) => ({
            id: row.id,
            source: row.source ?? "Manual",
            title: row.title,
            serviceDate: row.service_date,
            description: row.description,
            notes: row.notes,
            providerName: row.provider_name,
            engineHours:
              row.engine_hours === null
                ? null
                : Number(row.engine_hours),
            parts: row.parts ?? [],
            cost: row.cost === null ? null : Number(row.cost),
            currency: row.currency ?? "TRY",
            serviceRequestCode: null,
          })),
          page,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
        error: null,
      });
    } catch (error) {
      console.error("SERVİS KAYITLARI GETİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Servis kayıtları getirilemedi." },
      });
    }
  }
);

// Manuel servis kaydı ekle
router.post(
  "/:id/service-records",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;
      const {
        title,
        serviceDate,
        cost,
        description,
        notes,
        providerName,
        engineHours,
        parts,
      } = req.body;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      if (
        typeof title !== "string" ||
        !title.trim() ||
        !serviceDate ||
        !Number.isFinite(Number(cost)) ||
        Number(cost) < 0 ||
        Number.isNaN(Date.parse(serviceDate))
      ) {
        return res.status(400).json({
          success: false,
          data: null,
          error: { message: "Servis bilgilerini kontrol ediniz." },
        });
      }

      const result = await pool.query(
        `INSERT INTO service_records
         (
           id, boat_id, title, description, service_date,
           cost, source, notes, provider_name, engine_hours,
           parts, currency, created_at
         )
         VALUES
         (
           gen_random_uuid(), $1, $2, $3, $4,
           $5, 'Manual', $6, $7, $8,
           $9::jsonb, 'TRY', NOW()
         )
         RETURNING *`,
        [
          tekneId,
          title.trim(),
          description ?? null,
          serviceDate,
          Number(cost),
          notes ?? null,
          providerName ?? null,
          engineHours === null || engineHours === undefined
            ? null
            : Number(engineHours),
          JSON.stringify(Array.isArray(parts) ? parts : []),
        ]
      );

      const row = result.rows[0];

      return res.status(201).json({
        success: true,
        data: {
          id: row.id,
          source: "Manual",
          title: row.title,
          serviceDate: row.service_date,
          description: row.description,
          notes: row.notes,
          providerName: row.provider_name,
          engineHours:
            row.engine_hours === null ? null : Number(row.engine_hours),
          parts: row.parts ?? [],
          cost: Number(row.cost),
          currency: row.currency ?? "TRY",
          serviceRequestCode: null,
        },
        error: null,
      });
    } catch (error) {
      console.error("SERVİS KAYDI EKLENEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Servis kaydı eklenemedi." },
      });
    }
  }
);

// Manuel servis kaydını sil
router.delete(
  "/:id/service-records/:recordId",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const result = await pool.query(
        `DELETE FROM service_records
         WHERE id = $1
           AND boat_id = $2
           AND COALESCE(source, 'Manual') = 'Manual'
         RETURNING id`,
        [req.params.recordId, tekneId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Silinebilir servis kaydı bulunamadı." },
        });
      }

      return res.json({
        success: true,
        data: null,
        error: null,
      });
    } catch (error) {
      console.error("SERVİS KAYDI SİLİNEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Servis kaydı silinemedi." },
      });
    }
  }
);

// --------------------------------------------------
// TEKNE GİDERLERİ
// --------------------------------------------------

const giderKategorileri = [
  "Fuel",
  "Marina",
  "Maintenance",
  "Insurance",
  "Accessory",
  "Utilities",
  "Dues",
  "Other",
];

// Giderleri listele
router.get(
  "/:id/expenses",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const { page, pageSize, offset } = sayfalama(req);

      const result = await pool.query(
        `SELECT *
         FROM boat_expenses
         WHERE boat_id = $1
         ORDER BY expense_date DESC, created_at DESC
         LIMIT $2 OFFSET $3`,
        [tekneId, pageSize, offset]
      );

      const count = await pool.query(
        `SELECT COUNT(*)::int AS total
         FROM boat_expenses
         WHERE boat_id = $1`,
        [tekneId]
      );

      const totalCount = count.rows[0].total;

      return res.json({
        success: true,
        data: {
          items: result.rows.map((row) => ({
            id: row.id,
            category: row.category ?? "Other",
            expenseDate: row.expense_date,
            description: row.description || row.title,
            amount: Number(row.amount),
            currency: row.currency ?? "TRY",
            source: row.source ?? "Manual",
            serviceRequestCode: null,
          })),
          page,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
        error: null,
      });
    } catch (error) {
      console.error("GİDERLER GETİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Giderler getirilemedi." },
      });
    }
  }
);

// Gider özeti
router.get(
  "/:id/expenses/summary",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const result = await pool.query(
        `SELECT
           COALESCE(SUM(amount), 0) AS total_amount,
           COUNT(*)::int AS total_count
         FROM boat_expenses
         WHERE boat_id = $1`,
        [tekneId]
      );

      const categories = await pool.query(
        `SELECT
           category,
           SUM(amount) AS amount,
           COUNT(*)::int AS count
         FROM boat_expenses
         WHERE boat_id = $1
         GROUP BY category
         ORDER BY category`,
        [tekneId]
      );

      return res.json({
        success: true,
        data: {
          totalAmount: Number(result.rows[0].total_amount),
          totalCount: result.rows[0].total_count,
          currency: "TRY",
          categories: categories.rows.map((row) => ({
            category: row.category ?? "Other",
            amount: Number(row.amount),
            count: row.count,
          })),
        },
        error: null,
      });
    } catch (error) {
      console.error("GİDER ÖZETİ GETİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Gider özeti getirilemedi." },
      });
    }
  }
);

// Gider ekle
router.post(
  "/:id/expenses",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;
      const { category, expenseDate, description, amount } = req.body;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      if (
        !giderKategorileri.includes(category) ||
        typeof description !== "string" ||
        !description.trim() ||
        !expenseDate ||
        Number.isNaN(Date.parse(expenseDate)) ||
        !Number.isFinite(Number(amount)) ||
        Number(amount) <= 0
      ) {
        return res.status(400).json({
          success: false,
          data: null,
          error: { message: "Gider bilgilerini kontrol ediniz." },
        });
      }

      const result = await pool.query(
        `INSERT INTO boat_expenses
         (
           id, boat_id, title, amount, expense_date,
           description, category, currency, source, created_at
         )
         VALUES
         (
           gen_random_uuid(), $1, $2, $3, $4,
           $5, $6, 'TRY', 'Manual', NOW()
         )
         RETURNING *`,
        [
          tekneId,
          description.trim(),
          Number(amount),
          expenseDate,
          description.trim(),
          category,
        ]
      );

      const row = result.rows[0];

      return res.status(201).json({
        success: true,
        data: {
          id: row.id,
          category: row.category,
          expenseDate: row.expense_date,
          description: row.description,
          amount: Number(row.amount),
          currency: row.currency,
          source: "Manual",
          serviceRequestCode: null,
        },
        error: null,
      });
    } catch (error) {
      console.error("GİDER EKLENEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Gider eklenemedi." },
      });
    }
  }
);

// Gider sil
router.delete(
  "/:id/expenses/:expenseId",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const tekneId = req.params.id;

      if (!(await tekneSahibiMi(tekneId, req.userId!))) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      const result = await pool.query(
        `DELETE FROM boat_expenses
         WHERE id = $1
           AND boat_id = $2
           AND COALESCE(source, 'Manual') = 'Manual'
         RETURNING id`,
        [req.params.expenseId, tekneId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Silinebilir gider bulunamadı." },
        });
      }

      return res.json({
        success: true,
        data: null,
        error: null,
      });
    } catch (error) {
      console.error("GİDER SİLİNEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Gider silinemedi." },
      });
    }
  }
);

// --------------------------------------------------
// TEKNE DETAYI
// --------------------------------------------------

router.get(
  "/:id",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT
           b.*,
           p.photo_url,
           (
             SELECT eh.hours
             FROM engine_hours eh
             WHERE eh.boat_id = b.id
             ORDER BY eh.recorded_at DESC NULLS LAST, eh.id DESC
             LIMIT 1
           ) AS engine_hours
         FROM boats b
         LEFT JOIN LATERAL (
           SELECT photo_url
           FROM boat_photos
           WHERE boat_id = b.id
           ORDER BY is_cover DESC NULLS LAST, created_at DESC
           LIMIT 1
         ) p ON TRUE
         WHERE b.id = $1
           AND b.user_id = $2
           AND b.is_active = TRUE`,
        [req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      return res.json({
        success: true,
        data: tekneDonustur(result.rows[0]),
        error: null,
      });
    } catch (error) {
      console.error("TEKNE DETAYI GETİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Tekne detayı getirilemedi." },
      });
    }
  }
);

// Tekne bilgilerini güncelle
router.put(
  "/:id",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const {
        name,
        manufacturer,
        model,
        productionYear,
        lengthInMeters,
        isPrimary,
      } = req.body;

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          data: null,
          error: { message: "Tekne adı zorunludur." },
        });
      }

      const result = await pool.query(
        `UPDATE boats
         SET name = $1,
             brand = $2,
             model = $3,
             year = $4,
             length = $5,
             is_primary = $6,
             updated_at = NOW()
         WHERE id = $7
           AND user_id = $8
           AND is_active = TRUE
         RETURNING *`,
        [
          name.trim(),
          manufacturer ?? null,
          model ?? null,
          productionYear ?? null,
          lengthInMeters ?? null,
          isPrimary === true,
          req.params.id,
          req.userId,
        ]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      return res.json({
        success: true,
        data: tekneDonustur(result.rows[0]),
        error: null,
      });
    } catch (error) {
      console.error("TEKNE GÜNCELLENEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Tekne güncellenemedi." },
      });
    }
  }
);

// Tekneyi pasifleştir
router.delete(
  "/:id",
  kimlikDogrula,
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await pool.query(
        `UPDATE boats
         SET is_active = FALSE,
             updated_at = NOW()
         WHERE id = $1
           AND user_id = $2
           AND is_active = TRUE
         RETURNING id`,
        [req.params.id, req.userId]
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          data: null,
          error: { message: "Tekne bulunamadı." },
        });
      }

      return res.json({
        success: true,
        data: null,
        error: null,
      });
    } catch (error) {
      console.error("TEKNE PASİFLEŞTİRİLEMEDİ:", error);
      return res.status(500).json({
        success: false,
        data: null,
        error: { message: "Tekne pasifleştirilemedi." },
      });
    }
  }
);

export default router;
