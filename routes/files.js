const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { v4: uuidv4 } = require("uuid");
const { readDB, writeDB } = require("../models/db");
const { protect } = require("../middleware/auth");

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, "../uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const STORAGE_LIMIT = 10 * 1024 * 1024 * 1024; // 10GB per user

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = uuidv4();
    const ext = path.extname(file.originalname);
    cb(null, `${unique}${ext}`);
  },
});

const allowedTypes = [
  // Dokumen
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  // Gambar
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  // Video
  "video/mp4",
  "video/mkv",
  "video/x-matroska",
  "video/avi",
  "video/quicktime",
  // Audio
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/ogg",
  // Arsip
  "application/zip",
  "application/x-zip-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/x-7z-compressed",
  "application/gzip",
  // Lainnya
  "application/json",
  "text/csv",
];

const fileFilter = (req, file, cb) => {
  if (allowedTypes.includes(file.mimetype)) cb(null, true);
  else cb(new Error("Tipe file tidak didukung"), false);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 100 * 1024 * 1024,
  },
});

const getFileIcon = (mimetype) => {
  if (mimetype === "application/pdf") return "pdf";
  if (mimetype.includes("word")) return "word";
  if (mimetype.includes("excel") || mimetype.includes("sheet")) return "excel";
  if (mimetype.includes("powerpoint") || mimetype.includes("presentation"))
    return "ppt";
  if (mimetype.includes("image")) return "image";
  if (mimetype.includes("video")) return "video";
  if (mimetype.includes("audio")) return "audio";
  if (
    mimetype.includes("zip") ||
    mimetype.includes("rar") ||
    mimetype.includes("7z") ||
    mimetype.includes("gzip")
  )
    return "zip";
  if (mimetype === "text/csv") return "excel";
  if (mimetype === "application/json") return "txt";
  return "txt";
};

// Helper: hitung total storage user
const getUserStorageInfo = (userId, db) => {
  const userFiles = db.files.filter((f) => f.userId === userId);
  const used = userFiles.reduce((sum, f) => sum + f.size, 0);
  return {
    used,
    limit: STORAGE_LIMIT,
    remaining: STORAGE_LIMIT - used,
    usedPercent: parseFloat(((used / STORAGE_LIMIT) * 100).toFixed(2)),
  };
};

// @route GET /api/files — list user files
router.get("/", protect, (req, res) => {
  const db = readDB();
  const userFiles = db.files
    .filter((f) => f.userId === req.user.id)
    .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));
  res.json({ success: true, count: userFiles.length, files: userFiles });
});

// @route GET /api/files/storage — info kuota storage user
router.get("/storage", protect, (req, res) => {
  const db = readDB();
  const info = getUserStorageInfo(req.user.id, db);
  res.json({ success: true, storage: info });
});

// @route POST /api/files/upload
router.post("/upload", protect, (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res
          .status(400)
          .json({
            success: false,
            message: "File terlalu besar, maksimal 100MB",
          });
      }
      return res.status(400).json({ success: false, message: err.message });
    } else if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, message: "Tidak ada file yang diupload" });
    }

    const db = readDB();

    // Cek kuota storage per user (10GB)
    const { used, remaining } = getUserStorageInfo(req.user.id, db);
    if (used + req.file.size > STORAGE_LIMIT) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: `Kuota storage penuh. Sisa ruang: ${(remaining / (1024 * 1024)).toFixed(2)} MB dari 10 GB.`,
      });
    }

    const newFile = {
      id: uuidv4(),
      userId: req.user.id,
      originalName: req.file.originalname,
      filename: req.file.filename,
      mimetype: req.file.mimetype,
      size: req.file.size,
      icon: getFileIcon(req.file.mimetype),
      uploadedAt: new Date().toISOString(),
      description: req.body.description || "",
    };
    db.files.push(newFile);
    writeDB(db);
    res
      .status(201)
      .json({
        success: true,
        message: "File berhasil diupload",
        file: newFile,
      });
  });
});

// @route DELETE /api/files/:id
router.delete("/:id", protect, (req, res) => {
  const db = readDB();
  const fileIndex = db.files.findIndex(
    (f) => f.id === req.params.id && f.userId === req.user.id,
  );
  if (fileIndex === -1) {
    return res
      .status(404)
      .json({ success: false, message: "File tidak ditemukan" });
  }
  const file = db.files[fileIndex];
  const filePath = path.join(UPLOAD_DIR, file.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  db.files.splice(fileIndex, 1);
  writeDB(db);
  res.json({ success: true, message: "File berhasil dihapus" });
});

// @route GET /api/files/download/:id
router.get("/download/:id", protect, (req, res) => {
  const db = readDB();
  const file = db.files.find(
    (f) => f.id === req.params.id && f.userId === req.user.id,
  );
  if (!file)
    return res
      .status(404)
      .json({ success: false, message: "File tidak ditemukan" });
  const filePath = path.join(UPLOAD_DIR, file.filename);
  if (!fs.existsSync(filePath))
    return res
      .status(404)
      .json({ success: false, message: "File tidak ada di server" });
  res.download(filePath, file.originalName);
});

module.exports = router;
