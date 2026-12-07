
import { Router } from "express";
import { pool } from "../db.js";

const router = Router();

console.log("MARINAS ROUTES DOSYASI YÜKLENDİ");

function slugOlustur(deger: string) {
  return deger
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

router.get("/marinas", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, city, district, latitude, longitude, phone
       FROM marinas
       ORDER BY name ASC`
    );

    const items = result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: slugOlustur(row.name),
      city: row.city,
      district: row.district,
      latitude: row.latitude == null ? null : Number(row.latitude),
      longitude: row.longitude == null ? null : Number(row.longitude),
      contactPhone: row.phone,
      hasBoatyard: false,
    }));

    return res.json({
      success: true,
      data: items,
      error: null,
    });
  } catch (error) {
    console.error("MARİNALARI GETİRME HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Marinalar getirilemedi." },
    });
  }
});

export default router;
