
import { pool } from "./db.js";

const API = "https://micousta-api-360671931247.europe-west3.run.app";

async function aktar() {
  try {
    console.log("Eski API'den hizmet listesi alınıyor...");

    const listeCevap = await fetch(`${API}/api/services?pageSize=100`);
    const listeJson: any = await listeCevap.json();

    if (!listeJson.success || !Array.isArray(listeJson.data?.items)) {
      throw new Error("Hizmet listesi alınamadı.");
    }

    const hizmetler = listeJson.data.items;
    console.log(`${hizmetler.length} hizmet bulundu.`);

    let basarili = 0;
    let hatali = 0;

    for (const hizmet of hizmetler) {
      try {
        const cevap = await fetch(`${API}/api/services/${hizmet.slug}`);
        const json: any = await cevap.json();

        if (!json.success || !json.data) {
          throw new Error("Detay bilgisi alınamadı.");
        }

        const d = json.data;

        const tags = Array.isArray(d.tags)
          ? d.tags.map((t: any) =>
              typeof t === "string" ? t : t.value
            ).filter(Boolean)
          : null;

        await pool.query(
          `UPDATE services SET
            description = COALESCE($1, description),
            base_price = COALESCE($2, base_price),
            currency = COALESCE($3, currency),
            vat_rate = COALESCE($4, vat_rate),
            estimated_duration_label = COALESCE($5, estimated_duration_label),
            tags = COALESCE($6::text[], tags),
            scope_items = COALESCE($7::text[], scope_items),
            sample_questions = COALESCE($8::text[], sample_questions),
            sort_order = COALESCE($9, sort_order)
          WHERE slug = $10`,
          [
            d.description ?? null,
            d.basePrice ?? null,
            d.currency ?? null,
            d.vatRate ?? null,
            d.estimatedDurationLabel ?? null,
            tags,
            Array.isArray(d.scopeItems) ? d.scopeItems : null,
            Array.isArray(d.sampleQuestions) ? d.sampleQuestions : null,
            d.sortOrder ?? null,
            d.slug
          ]
        );

        basarili++;
        console.log(`✓ ${basarili}/${hizmetler.length}: ${d.name}`);

        await new Promise(resolve => setTimeout(resolve, 150));
      } catch (error: any) {
        hatali++;
        console.log(`✗ ${hizmet.name}: ${error.message}`);
      }
    }

    console.log("\nAktarım tamamlandı.");
    console.log("Başarılı:", basarili);
    console.log("Hatalı:", hatali);
  } catch (error) {
    console.error("Aktarım hatası:", error);
  } finally {
    await pool.end();
  }
}

aktar();
