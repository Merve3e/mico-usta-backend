
import { Router } from "express";
import { pool } from "../db.js";

const router = Router();

// Kategorileri getir
router.get("/categories", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        c.id,
        c.name,
        c.slug,
        c.description,
        COUNT(s.id)::int AS service_type_count
      FROM categories c
      LEFT JOIN services s
        ON s.category_id = c.id
        AND s.is_active = true
      WHERE c.is_active = true
      GROUP BY c.id
      ORDER BY c.created_at ASC, c.name ASC
    `);

    const categories = result.rows.map((row: any, index: number) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description ?? "",
      iconKey: row.slug,
      sortOrder: index + 1,
      serviceTypeCount: row.service_type_count,
    }));

    res.json({
      success: true,
      data: categories,
      error: null,
    });
  } catch (error) {
    console.error("Kategoriler alınamadı:", error);
    res.status(500).json({
      success: false,
      data: null,
      error: "Kategoriler alınırken hata oluştu.",
    });
  }
});

// Hizmetleri getir
router.get("/services", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number(req.query.pageSize) || 20)
    );

    const countResult = await pool.query(`
      SELECT COUNT(*)::int AS total
      FROM services
      WHERE is_active = true
    `);

    const totalCount = countResult.rows[0].total;
    const totalPages = Math.ceil(totalCount / pageSize);

    const result = await pool.query(
      `
      SELECT
        s.id,
        s.name,
        s.slug,
        s.category_id,
        c.name AS category_name,
        s.base_price,
        s.estimated_duration_label,
        s.tags
      FROM services s
      LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.is_active = true
      ORDER BY s.name ASC
      LIMIT $1 OFFSET $2
      `,
      [pageSize, (page - 1) * pageSize]
    );

    const items = result.rows.map((row: any) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      serviceCategoryId: row.category_id,
      categoryName: row.category_name ?? "",
      basePrice: Number(row.base_price ?? 0),
      estimatedDurationLabel:
        row.estimated_duration_label ?? "Belirtilmedi",
      tags: row.tags ?? [],
    }));

    res.json({
      success: true,
      data: {
        items,
        page,
        pageSize,
        totalCount,
        totalPages,
      },
      error: null,
    });
  } catch (error) {
    console.error("Hizmetler alınamadı:", error);
    res.status(500).json({
      success: false,
      data: null,
      error: "Hizmetler alınırken hata oluştu.",
    });
  }
});

// Hizmet detayını getir
router.get("/services/:slug", async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT
        s.id,
        s.name,
        s.slug,
        s.description,
        s.category_id,
        c.name AS category_name,
        c.slug AS category_slug,
        s.base_price,
        s.estimated_duration_label,
        s.scope_items,
        s.tags,
        s.sample_questions
      FROM services s
      LEFT JOIN categories c ON c.id = s.category_id
      WHERE s.slug = $1 AND s.is_active = true
      LIMIT 1
      `,
      [req.params.slug]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        data: null,
        error: "Hizmet bulunamadı.",
      });
    }

    const row = result.rows[0];

    res.json({
      success: true,
      data: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        serviceCategoryId: row.category_id,
        categoryName: row.category_name ?? "",
        basePrice: Number(row.base_price ?? 0),
        estimatedDurationLabel:
          row.estimated_duration_label ?? "Belirtilmedi",
        description: row.description ?? "",
        categorySlug: row.category_slug ?? "",
        scopeItems: row.scope_items ?? [],
        tags: (row.tags ?? []).map((tag: string) => ({
          value: tag,
          weight: 1,
        })),
        sampleQuestions: row.sample_questions ?? [],
      },
      error: null,
    });
  } catch (error) {
    console.error("Hizmet detayı alınamadı:", error);
    res.status(500).json({
      success: false,
      data: null,
      error: "Hizmet detayı alınırken hata oluştu.",
    });
  }
});

export default router;
