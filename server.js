
require("dotenv").config();

const express = require("express");
const path = require("path");
const { Pool } = require("pg");
const { randomUUID } = require("crypto");
const bcrypt = require("bcrypt");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// DATABASE CONNECTION
// ==========================================

const pool = new Pool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    ssl: process.env.DB_SSL === "true"
        ? { rejectUnauthorized: false }
        : false
});

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
    session({
        store: new PgSession({
            pool,
            createTableIfMissing: true
        }),
        secret:
            process.env.SESSION_SECRET ||
            "permitpulse-local-development-secret",
        resave: false,
        saveUninitialized: false,
        cookie: {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 7 * 24 * 60 * 60 * 1000
        }
    })
);

// ==========================================
// AUTHENTICATION
// ==========================================

function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({
            message: "Please log in first"
        });
    }

    next();
}

// ==========================================
// DATABASE INITIALIZATION
// ==========================================

async function initializeDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id UUID PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS signals (
            id UUID PRIMARY KEY,
            user_id UUID REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            location TEXT NOT NULL,
            type TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'Medium',
            description TEXT,
            tags TEXT[],
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await pool.query(`
        ALTER TABLE signals
        ADD COLUMN IF NOT EXISTS user_id UUID
        REFERENCES users(id) ON DELETE CASCADE
    `);

    // Public signal source details
    await pool.query(`
        ALTER TABLE signals
        ADD COLUMN IF NOT EXISTS source_name TEXT,
        ADD COLUMN IF NOT EXISTS source_url TEXT,
        ADD COLUMN IF NOT EXISTS external_id TEXT
    `);

    // Prevent duplicate imported public signals
    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS
        unique_public_signal_external_id
        ON signals (external_id)
        WHERE user_id IS NULL
        AND external_id IS NOT NULL
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS saved_leads (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL
                REFERENCES users(id) ON DELETE CASCADE,
            lead_id TEXT NOT NULL,
            title TEXT NOT NULL,
            location TEXT NOT NULL,
            type TEXT NOT NULL,
            priority TEXT NOT NULL,
            description TEXT,
            saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (user_id, lead_id)
        )
    `);

    await pool.query(`
        ALTER TABLE saved_leads
        ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'New'
    `);

    console.log("Database tables ready!");
}

// ==========================================
// HOME PAGE
// ==========================================

app.get("/", (req, res) => {
    if (req.session.userId) {
        return res.redirect("/dashboard.html");
    }

    res.redirect("/login.html");
});

// ==========================================
// PROTECT DASHBOARD
// ==========================================

app.get("/dashboard.html", requireAuth, (req, res) => {
    res.sendFile(
        path.join(__dirname, "public", "dashboard.html")
    );
});

// ==========================================
// STATIC FILES
// ==========================================

app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/api/health", (req, res) => {
    res.json({
        status: "OK",
        app: "PermitPulse"
    });
});

// ==========================================
// REGISTER
// ==========================================

app.post("/api/auth/register", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                message: "Please fill in all fields"
            });
        }

        if (password.length < 6) {
            return res.status(400).json({
                message: "Password must be at least 6 characters"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const existingUser = await pool.query(
            "SELECT id FROM users WHERE email = $1",
            [normalizedEmail]
        );

        if (existingUser.rows.length > 0) {
            return res.status(409).json({
                message: "An account with this email already exists"
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const userId = randomUUID();

        const result = await pool.query(
            `INSERT INTO users
                (id, name, email, password_hash)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, email`,
            [
                userId,
                name.trim(),
                normalizedEmail,
                passwordHash
            ]
        );

        req.session.userId = userId;
        req.session.userName = result.rows[0].name;

        res.status(201).json({
            message: "Account created successfully",
            user: result.rows[0]
        });
    } catch (error) {
        console.error("Register error:", error);

        res.status(500).json({
            message: "Could not create account"
        });
    }
});

// ==========================================
// LOGIN
// ==========================================

app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Please enter email and password"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const result = await pool.query(
            "SELECT * FROM users WHERE email = $1",
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = result.rows[0];

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        req.session.userId = user.id;
        req.session.userName = user.name;

        res.json({
            message: "Login successful",
            user: {
                id: user.id,
                name: user.name,
                email: user.email
            }
        });
    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            message: "Could not log in"
        });
    }
});

// ==========================================
// CURRENT USER
// ==========================================

app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, name, email
             FROM users
             WHERE id = $1`,
            [req.session.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        res.json({
            user: result.rows[0]
        });
    } catch (error) {
        console.error("Current user error:", error);

        res.status(500).json({
            message: "Could not load user"
        });
    }
});

// ==========================================
// LOGOUT
// ==========================================

app.post("/api/auth/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).json({
                message: "Could not log out"
            });
        }

        res.clearCookie("connect.sid");

        res.json({
            message: "Logged out successfully"
        });
    });
});

// ==========================================
// GET SIGNALS
// Public signals + user's own signals
// ==========================================

app.get("/api/signals", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *
             FROM signals
             WHERE user_id IS NULL
                OR user_id = $1
             ORDER BY created_at DESC`,
            [req.session.userId]
        );

        res.json(result.rows);
    } catch (error) {
        console.error("Get signals error:", error);

        res.status(500).json({
            message: "Could not load signals"
        });
    }
});

// ==========================================
// GET SINGLE SIGNAL
// ==========================================

app.get("/api/signals/:id", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *
             FROM signals
             WHERE id = $1
             AND (user_id IS NULL OR user_id = $2)`,
            [req.params.id, req.session.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Signal not found"
            });
        }

        res.json(result.rows[0]);
    } catch (error) {
        console.error("Get signal error:", error);

        res.status(500).json({
            message: "Could not load signal"
        });
    }
});

// ==========================================
// CREATE USER SIGNAL
// ==========================================

app.post("/api/signals", requireAuth, async (req, res) => {
    try {
        const {
            title,
            location,
            type,
            priority,
            description,
            tags
        } = req.body;

        if (!title || !location || !type) {
            return res.status(400).json({
                message: "Title, location and type are required"
            });
        }

        const result = await pool.query(
            `INSERT INTO signals
                (
                    id,
                    user_id,
                    title,
                    location,
                    type,
                    priority,
                    description,
                    tags
                )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *`,
            [
                randomUUID(),
                req.session.userId,
                title,
                location,
                type,
                priority || "Medium",
                description || "",
                Array.isArray(tags) ? tags : []
            ]
        );

        res.status(201).json(result.rows[0]);
    } catch (error) {
        console.error("Create signal error:", error);

        res.status(500).json({
            message: "Could not create signal"
        });
    }
});

// ==========================================
// DELETE USER SIGNAL
// ==========================================

app.delete("/api/signals/:id", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM signals
             WHERE id = $1 AND user_id = $2
             RETURNING id`,
            [req.params.id, req.session.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Signal not found"
            });
        }

        res.json({
            message: "Signal deleted successfully"
        });
    } catch (error) {
        console.error("Delete signal error:", error);

        res.status(500).json({
            message: "Could not delete signal"
        });
    }
});

// ==========================================
// CSV PARSER
// Handles commas and quotes inside CSV fields
// ==========================================

function parseCSV(csvText) {
    const rows = [];
    let row = [];
    let field = "";
    let insideQuotes = false;

    for (let i = 0; i < csvText.length; i++) {
        const char = csvText[i];
        const nextChar = csvText[i + 1];

        if (char === '"' && insideQuotes && nextChar === '"') {
            field += '"';
            i++;
        } else if (char === '"') {
            insideQuotes = !insideQuotes;
        } else if (char === "," && !insideQuotes) {
            row.push(field.trim());
            field = "";
        } else if (
            (char === "\n" || char === "\r") &&
            !insideQuotes
        ) {
            if (char === "\r" && nextChar === "\n") {
                i++;
            }

            row.push(field.trim());

            if (row.some(value => value !== "")) {
                rows.push(row);
            }

            row = [];
            field = "";
        } else {
            field += char;
        }
    }

    if (field.length > 0 || row.length > 0) {
        row.push(field.trim());

        if (row.some(value => value !== "")) {
            rows.push(row);
        }
    }

    if (rows.length < 2) {
        return [];
    }

    const headers = rows[0].map(header =>
        header.trim().toLowerCase()
    );

    return rows.slice(1).map(values => {
        const record = {};

        headers.forEach((header, index) => {
            record[header] = values[index] || "";
        });

        return record;
    });
}

// ==========================================
// IMPORT PUBLIC SIGNALS FROM CSV
// Protected using IMPORT_SECRET
// ==========================================

app.post(
    "/api/admin/import-signals",
    express.text({
        type: ["text/csv", "application/csv"],
        limit: "2mb"
    }),
    async (req, res) => {
        try {
            const importSecret = process.env.IMPORT_SECRET;
            const providedSecret = req.headers["x-import-secret"];

            if (!importSecret || providedSecret !== importSecret) {
                return res.status(401).json({
                    message: "Unauthorized import request"
                });
            }

            if (typeof req.body !== "string" || !req.body.trim()) {
                return res.status(400).json({
                    message: "Please provide CSV data"
                });
            }

            const records = parseCSV(req.body);

            if (records.length === 0) {
                return res.status(400).json({
                    message: "CSV contains no data rows"
                });
            }

            let processed = 0;

            for (const record of records) {
                const externalId = record.external_id;
                const title = record.title;
                const location = record.location;
                const type = record.type;

                if (!externalId || !title || !location || !type) {
                    continue;
                }

                let sourceUrl = record.source_url || null;

                if (sourceUrl) {
                    try {
                        const parsedUrl = new URL(sourceUrl);

                        if (
                            parsedUrl.protocol !== "http:" &&
                            parsedUrl.protocol !== "https:"
                        ) {
                            sourceUrl = null;
                        }
                    } catch {
                        sourceUrl = null;
                    }
                }

                const tags = record.tags
                    ? record.tags
                        .split(";")
                        .map(tag => tag.trim())
                        .filter(Boolean)
                    : [];

                await pool.query(
                    `INSERT INTO signals
                        (
                            id,
                            user_id,
                            title,
                            location,
                            type,
                            priority,
                            description,
                            tags,
                            source_name,
                            source_url,
                            external_id
                        )
                     VALUES
                        ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                     ON CONFLICT (external_id)
                     WHERE user_id IS NULL
                       AND external_id IS NOT NULL
                     DO UPDATE SET
                        title = EXCLUDED.title,
                        location = EXCLUDED.location,
                        type = EXCLUDED.type,
                        priority = EXCLUDED.priority,
                        description = EXCLUDED.description,
                        tags = EXCLUDED.tags,
                        source_name = EXCLUDED.source_name,
                        source_url = EXCLUDED.source_url`,
                    [
                        randomUUID(),
                        title,
                        location,
                        type,
                        record.priority || "Medium",
                        record.description || "",
                        tags,
                        record.source_name || "Public source",
                        sourceUrl,
                        externalId
                    ]
                );

                processed++;
            }

            res.json({
                message: "CSV import completed",
                processed,
                importedOrUpdated: processed
            });
        } catch (error) {
            console.error("CSV import error:", error);

            res.status(500).json({
                message: "Could not import CSV signals"
            });
        }
    }
);

// ==========================================
// GET SAVED LEADS
// ==========================================

app.get("/api/saved-leads", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *
             FROM saved_leads
             WHERE user_id = $1
             ORDER BY saved_at DESC`,
            [req.session.userId]
        );

        res.json(result.rows);
    } catch (error) {
        console.error("Get saved leads error:", error);

        res.status(500).json({
            message: "Could not load saved leads"
        });
    }
});

// ==========================================
// SAVE LEAD
// ==========================================

app.post("/api/saved-leads", requireAuth, async (req, res) => {
    try {
        const {
            leadId,
            title,
            location,
            type,
            priority,
            description
        } = req.body;

        if (
            leadId === undefined ||
            !title ||
            !location ||
            !type ||
            !priority
        ) {
            return res.status(400).json({
                message: "Missing saved lead information"
            });
        }

        const result = await pool.query(
            `INSERT INTO saved_leads
                (
                    id,
                    user_id,
                    lead_id,
                    title,
                    location,
                    type,
                    priority,
                    description,
                    status
                )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'New')
             ON CONFLICT (user_id, lead_id)
             DO NOTHING
             RETURNING *`,
            [
                randomUUID(),
                req.session.userId,
                String(leadId),
                title,
                location,
                type,
                priority,
                description || ""
            ]
        );

        if (result.rows.length > 0) {
            return res.status(201).json(result.rows[0]);
        }

        const existing = await pool.query(
            `SELECT *
             FROM saved_leads
             WHERE user_id = $1 AND lead_id = $2`,
            [req.session.userId, String(leadId)]
        );

        res.json(existing.rows[0]);
    } catch (error) {
        console.error("Save lead error:", error);

        res.status(500).json({
            message: "Could not save lead"
        });
    }
});

// ==========================================
// DELETE SAVED LEAD
// ==========================================

app.delete("/api/saved-leads/:leadId", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM saved_leads
             WHERE lead_id = $1 AND user_id = $2
             RETURNING id`,
            [String(req.params.leadId), req.session.userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Saved lead not found"
            });
        }

        res.json({
            message: "Saved lead removed successfully"
        });
    } catch (error) {
        console.error("Delete saved lead error:", error);

        res.status(500).json({
            message: "Could not remove saved lead"
        });
    }
});

// ==========================================
// UPDATE SAVED LEAD STATUS
// ==========================================

app.patch(
    "/api/saved-leads/:leadId/status",
    requireAuth,
    async (req, res) => {
        try {
            const { status } = req.body;
            const { leadId } = req.params;

            if (
                typeof status !== "string" ||
                !status.trim() ||
                status.length > 50
            ) {
                return res.status(400).json({
                    message: "Please provide a valid status"
                });
            }

            const result = await pool.query(
                `UPDATE saved_leads
                 SET status = $1
                 WHERE lead_id = $2 AND user_id = $3
                 RETURNING *`,
                [
                    status.trim(),
                    String(leadId),
                    req.session.userId
                ]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    message: "Saved lead not found"
                });
            }

            res.json({
                message: "Lead status updated",
                lead: result.rows[0]
            });
        } catch (error) {
            console.error("Update lead status error:", error);

            res.status(500).json({
                message: "Could not update lead status"
            });
        }
    }
);

// ==========================================
// START SERVER
// ==========================================

initializeDatabase()
    .then(() => {
        app.listen(PORT, () => {
            console.log(
                `PermitPulse running at http://localhost:${PORT}`
            );
        });
    })
    .catch(error => {
        console.error("Database initialization failed:", error);
        process.exit(1);
    });
