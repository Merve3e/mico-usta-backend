import { Router } from "express";
import { pool } from "../db.js";
console.log("BOATYARDS ROUTES DOSYASI YÜKLENDİ");

const router = Router();

router.get("/boatyards", async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        id,
        name,
        city,
        district,
        address,
        latitude,
        longitude,
        phone,
        image_url,
        created_at
      FROM boatyards
      ORDER BY name ASC
    `);

    const items = result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      district: row.district,
      address: row.address,
      latitude: row.latitude === null ? null : Number(row.latitude),
      longitude: row.longitude === null ? null : Number(row.longitude),
      contactPhone: row.phone,
      imageUrl: row.image_url,
      createdAt: row.created_at,
    }));

    res.json({
      success: true,
      data: items,
      error: null,
    });
  } catch (error) {
    console.error("Çekek yerleri listelenemedi:", error);
    res.status(500).json({
      success: false,
      data: null,
      error: "Çekek yerleri alınamadı.",
    });
  }
});

export default router;