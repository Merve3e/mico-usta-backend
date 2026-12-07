
import express from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import {
  createHash,
  randomInt,
  randomBytes,
} from "crypto";
import { pool } from "../db.js";

const router = express.Router();

const OTP_SURESI = 5 * 60 * 1000;
const OTP_TEKRAR_SURESI = 60 * 1000;
const OTP_MAX_DENEME = 5;
const ACCESS_SURESI = 15 * 60 * 1000;
const REFRESH_SURESI = 30 * 24 * 60 * 60 * 1000;

function telefonDuzenle(phone: unknown): string | null {
  if (typeof phone !== "string") return null;

  const normalized = phone.trim().replace(/[^\d+]/g, "");

  if (normalized.replace(/\D/g, "").length < 10) {
    return null;
  }

  return normalized;
}

function refreshHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function accessTokenOlustur(user: any) {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET .env dosyasında tanımlı değil.");
  }

  const accessToken = jwt.sign(
    { sub: user.id, role: user.role },
    secret,
    { expiresIn: "15m" }
  );

  return {
    accessToken,
    accessTokenExpiresAt: new Date(
      Date.now() + ACCESS_SURESI
    ).toISOString(),
  };
}

async function oturumOlustur(user: any) {
  const access = accessTokenOlustur(user);

  const refreshToken = randomBytes(48).toString("hex");

  const refreshTokenExpiresAt = new Date(
    Date.now() + REFRESH_SURESI
  );

  await pool.query(
    `INSERT INTO refresh_tokens
    (id, user_id, token_hash, expires_at, created_at)
    VALUES (gen_random_uuid(), $1, $2, $3, NOW())`,
    [
      user.id,
      refreshHash(refreshToken),
      refreshTokenExpiresAt,
    ]
  );

  return {
    ...access,
    refreshToken,
    refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
    user: {
      id: user.id,
      fullName: user.full_name ?? "",
      phoneNumber: user.phone,
      email: user.email ?? null,
      role: user.role,
      isProfileComplete: Boolean(user.full_name),
    },
  };
}

// TELEFON NUMARASINA OTP GÖNDERME İSTEĞİ
router.post("/otp/request", async (req, res) => {
  try {
    const phone = telefonDuzenle(req.body.phone);

    if (!phone) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Geçerli bir telefon numarası girin." },
      });
    }

    const sonKod = await pool.query(
      `SELECT created_at
       FROM otp_codes
       WHERE phone = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [phone]
    );

    if (sonKod.rows.length > 0) {
      const sonIstek = new Date(
        sonKod.rows[0].created_at
      ).getTime();

      if (Date.now() - sonIstek < OTP_TEKRAR_SURESI) {
        return res.status(429).json({
          success: false,
          data: null,
          error: {
            message: "Yeni kod istemeden önce biraz bekleyin.",
          },
        });
      }
    }

    const code = randomInt(100000, 1000000).toString();
    const codeHash = await bcrypt.hash(code, 10);

    const expiresAt = new Date(Date.now() + OTP_SURESI);

    await pool.query(
      `INSERT INTO otp_codes
      (id, phone, code_hash, expires_at, attempts, created_at)
      VALUES (gen_random_uuid(), $1, $2, $3, 0, NOW())`,
      [phone, codeHash, expiresAt]
    );

    return res.json({
      success: true,
      data: {
        expiresInSeconds: 300,
        resendAfterSeconds: 60,
        ...(process.env.NODE_ENV !== "production"
          ? { devCode: code }
          : {}),
      },
      error: null,
    });
  } catch (error) {
    console.error("OTP İSTEK HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Doğrulama kodu oluşturulamadı." },
    });
  }
});

// OTP KODUNU DOĞRULAMA
router.post("/otp/verify", async (req, res) => {
  try {
    const phone = telefonDuzenle(req.body.phone);
    const code = req.body.code;

    if (!phone || typeof code !== "string" || !/^\d{6}$/.test(code)) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Telefon numarası veya kod geçersiz." },
      });
    }

    const otpResult = await pool.query(
      `SELECT *
       FROM otp_codes
       WHERE phone = $1
       AND verified_at IS NULL
       AND expires_at > NOW()
       AND attempts < $2
       ORDER BY created_at DESC
       LIMIT 1`,
      [phone, OTP_MAX_DENEME]
    );

    if (otpResult.rows.length === 0) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Kod geçersiz veya süresi dolmuş." },
      });
    }

    const otp = otpResult.rows[0];

    await pool.query(
      `UPDATE otp_codes
       SET attempts = attempts + 1
       WHERE id = $1`,
      [otp.id]
    );

    const dogruKod = await bcrypt.compare(code, otp.code_hash);

    if (!dogruKod) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Doğrulama kodu hatalı." },
      });
    }

    await pool.query(
      `UPDATE otp_codes
       SET verified_at = NOW()
       WHERE id = $1`,
      [otp.id]
    );

    let userResult = await pool.query(
      `SELECT *
       FROM users
       WHERE phone = $1
       LIMIT 1`,
      [phone]
    );

    if (userResult.rows.length === 0) {
      userResult = await pool.query(
        `INSERT INTO users
        (id, phone, role, is_active, created_at, updated_at)
        VALUES (gen_random_uuid(), $1, 'Customer', TRUE, NOW(), NOW())
        RETURNING *`,
        [phone]
      );
    }

    const user = userResult.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        data: null,
        error: { message: "Bu kullanıcı hesabı aktif değil." },
      });
    }

    const tokens = await oturumOlustur(user);

    return res.json({
      success: true,
      data: tokens,
      error: null,
    });
  } catch (error) {
    console.error("OTP DOĞRULAMA HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Doğrulama işlemi başarısız." },
    });
  }
});

// TOKEN YENİLEME
router.post("/refresh", async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken;

    if (typeof refreshToken !== "string" || !refreshToken) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Refresh token gerekli." },
      });
    }

    const result = await pool.query(
      `SELECT users.*
       FROM refresh_tokens
       JOIN users ON users.id = refresh_tokens.user_id
       WHERE refresh_tokens.token_hash = $1
       AND refresh_tokens.revoked_at IS NULL
       AND refresh_tokens.expires_at > NOW()
       LIMIT 1`,
      [refreshHash(refreshToken)]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        data: null,
        error: { message: "Oturum süresi dolmuş." },
      });
    }

    await pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE token_hash = $1`,
      [refreshHash(refreshToken)]
    );

    const tokens = await oturumOlustur(result.rows[0]);

    return res.json({
      success: true,
      data: tokens,
      error: null,
    });
  } catch (error) {
    console.error("TOKEN YENİLEME HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Oturum yenilenemedi." },
    });
  }
});

// OTURUMU KAPATMA
router.post("/logout", async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken;

    if (typeof refreshToken !== "string" || !refreshToken) {
      return res.status(400).json({
        success: false,
        data: null,
        error: { message: "Refresh token gerekli." },
      });
    }

    await pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE token_hash = $1
       AND revoked_at IS NULL`,
      [refreshHash(refreshToken)]
    );

    return res.json({
      success: true,
      data: null,
      error: null,
    });
  } catch (error) {
    console.error("OTURUM KAPATMA HATASI:", error);

    return res.status(500).json({
      success: false,
      data: null,
      error: { message: "Oturum kapatılamadı." },
    });
  }
});

export default router;
