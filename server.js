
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

// ===============================
// DATABASE
// ===============================

if (!process.env.DATABASE_URL && !process.env.DB_HOST) {
    console.warn("Warning: DATABASE_URL is not set.");
}

const pool = process.env.DATABASE_URL
    ? new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    })
    : new Pool({
        host: process.env.DB_HOST || "localhost",
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD
    });

// ===============================
// MIDDLEWARE
// ===============================

app.set("trust proxy", 1);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ===============================
// DATABASE SETUP
// ===============================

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

    // Add a default Free plan to existing and new users.
    await pool.query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free'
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

    await pool.query(`
        ALTER TABLE signals
        ADD COLUMN IF NOT EXISTS source_name TEXT,
        ADD COLUMN IF NOT EXISTS source_url TEXT,
        ADD COLUMN IF NOT EXISTS external_id TEXT
    `);

    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS unique_public_signal_external_id
        ON signals (external_id)
        WHERE user_id IS NULL AND external_id IS NOT NULL
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS saved_leads (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            lead_id TEXT NOT NULL,
            title TEXT NOT NULL,
            location TEXT NOT NULL,
            type TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'Medium',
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

// Run database setup before handling requests.
const databaseReady = initializeDatabase();

// Wait for database setup before using routes.
app.use(async (req, res, next) => {
    try {
        await databaseReady;
        next();
    } catch (error) {
        console.error("Database initialization error:", error);
        res.status(500).json({
            message: "Database connection failed"
        });
    }
});

// ===============================
// SESSION
// ===============================

if (!process.env.SESSION_SECRET) {
    console.error("SESSION_SECRET is missing.");
}

app.use(
    session({
        proxy: true,
        store: new PgSession({
            pool: pool,
            tableName: "permitpulse_sessions",
            createTableIfMissing: true
        }),
        secret: process.env.SESSION_SECRET || "development-only-secret",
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

// ===============================
// AUTH MIDDLEWARE
// ===============================

function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) {
        if (req.path.startsWith("/api/")) {
            return res.status(401).json({
                message: "Unauthorized"
            });
        }

        return res.redirect("/login.html");
    }

    next();
}

// ===============================
// HOME
// ===============================

app.get("/", (req, res) => {
    if (req.session.userId) {
        return res.redirect("/dashboard.html");
    }

    res.redirect("/login.html");
});

// ===============================
// PROTECT DASHBOARD
// ===============================

app.get("/dashboard.html", requireAuth, (req, res) => {
    res.sendFile(
        path.join(__dirname, "public", "dashboard.html")
    );
});

// ===============================
// STATIC FILES
// ===============================

app.use(express.static(path.join(__dirname, "public")));

// ===============================
// HEALTH CHECK
// ===============================

app.get("/api/health", (req, res) => {
    res.json({
        status: "OK",
        app: "PermitPulse"
    });
});

// ===============================
// REGISTER
// ===============================

app.post("/api/auth/register", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (
            typeof name !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            !name.trim() ||
            !email.trim() ||
            !password
        ) {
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
             RETURNING id, name, email, plan`,
            [
                userId,
                name.trim(),
                normalizedEmail,
                passwordHash
            ]
        );

        const user = result.rows[0];

        req.session.regenerate((err) => {
            if (err) {
                console.error("Session regenerate error:", err);

                return res.status(500).json({
                    message: "Account created, but login session failed"
                });
            }

            req.session.userId = user.id;
            req.session.userName = user.name;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error("Session save error:", saveError);

                    return res.status(500).json({
                        message: "Account created, but session could not be saved"
                    });
                }

                res.status(201).json({
                    message: "Account created successfully",
                    user
                });
            });
        });
    } catch (error) {
        console.error("Register error:", error);

        if (error.code === "23505") {
            return res.status(409).json({
                message: "An account with this email already exists"
            });
        }

        res.status(500).json({
            message: "Could not create account"
        });
    }
});

// ===============================
// LOGIN
// ===============================

app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password
        ) {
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

        req.session.regenerate((err) => {
            if (err) {
                console.error("Session regenerate error:", err);

                return res.status(500).json({
                    message: "Could not create login session"
                });
            }

            req.session.userId = user.id;
            req.session.userName = user.name;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error("Session save error:", saveError);

                    return res.status(500).json({
                        message: "Could not save login session"
                    });
                }

                res.json({
                    message: "Login successful",
                    user: {
                        id: user.id,
                        name: user.name,
                        email: user.email,
                        plan: user.plan || "free"
                    }
                });
            });
        });
    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            message: "Could not log in"
        });
    }
});

// ===============================
// CURRENT USER
// ===============================

app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, name, email, plan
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

// ===============================
// LOGOUT
// ===============================

app.post("/api/auth/logout", (req, res) => {
    if (!req.session) {
        res.clearCookie("connect.sid");
        return res.json({
            message: "Logged out successfully"
        });
    }

    req.session.destroy((error) => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).json({
                message: "Could not log out"
            });
        }

        res.clearCookie("connect.sid", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax"
        });

        res.json({
            message: "Logged out successfully"
        });
    });
});

// ===============================
// GET SIGNALS
// ===============================

app.get("/api/signals", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *
             FROM signals
             WHERE user_id IS NULL OR user_id = $1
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

// ===============================
// GET ONE SIGNAL
// ===============================

app.get("/api/signals/:id", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *
             FROM signals
             WHERE id = $1
             AND (user_id IS NULL OR user_id = $2)`,
            [
                req.params.id,
                req.session.userId
            ]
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

// ===============================
// CREATE SIGNAL
// ===============================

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

        if (
            typeof title !== "string" ||
            typeof location !== "string" ||
            typeof type !== "string" ||
            !title.trim() ||
            !location.trim() ||
            !type.trim()
        ) {
            return res.status(400).json({
                message: "Title, location and type are required"
            });
        }

        const result = await pool.query(
            `INSERT INTO signals
                (id, user_id, title, location, type,
                 priority, description, tags)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *`,
            [
                randomUUID(),
                req.session.userId,
                title.trim(),
                location.trim(),
                type.trim(),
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

// ===============================
// DELETE SIGNAL
// ===============================

app.delete("/api/signals/:id", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM signals
             WHERE id = $1
             AND user_id = $2
             RETURNING id`,
            [
                req.params.id,
                req.session.userId
            ]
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

// ===============================
// GET SAVED LEADS
// ===============================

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

// ===============================
// SAVE LEAD
// ===============================

app.post("/api/saved-leads", requireAuth, async (req, res) => {
    try {
        const {
            lead_id,
            leadId,
            id,
            title,
            location,
            type,
            priority,
            description
        } = req.body;

        const leadIdValue = lead_id || leadId || id;

        if (
            !leadIdValue ||
            !title ||
            !location ||
            !type
        ) {
            return res.status(400).json({
                message: "Lead ID, title, location and type are required"
            });
        }

        const result = await pool.query(
            `INSERT INTO saved_leads
                (id, user_id, lead_id, title, location,
                 type, priority, description, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (user_id, lead_id)
             DO UPDATE SET
                title = EXCLUDED.title,
                location = EXCLUDED.location,
                type = EXCLUDED.type,
                priority = EXCLUDED.priority,
                description = EXCLUDED.description
             RETURNING *`,
            [
                randomUUID(),
                req.session.userId,
                String(leadIdValue),
                title,
                location,
                type,
                priority || "Medium",
                description || "",
                "New"
            ]
        );

        res.status(201).json(result.rows[0]);
    } catch (error) {
        console.error("Save lead error:", error);

        res.status(500).json({
            message: "Could not save lead"
        });
    }
});

// ===============================
// UPDATE SAVED LEAD STATUS
// ===============================

app.patch("/api/saved-leads/:leadId/status", requireAuth, async (req, res) => {
    try {
        const { status } = req.body;

        if (typeof status !== "string" || !status.trim()) {
            return res.status(400).json({
                message: "Status is required"
            });
        }

        const result = await pool.query(
            `UPDATE saved_leads
             SET status = $1
             WHERE user_id = $2
             AND (lead_id = $3 OR id::text = $3)
             RETURNING *`,
            [
                status.trim(),
                req.session.userId,
                req.params.leadId
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Saved lead not found"
            });
        }

        res.json(result.rows[0]);
    } catch (error) {
        console.error("Update saved lead error:", error);

        res.status(500).json({
            message: "Could not update saved lead"
        });
    }
});

// ===============================
// DELETE SAVED LEAD
// ===============================

app.delete("/api/saved-leads/:leadId", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM saved_leads
             WHERE user_id = $1
             AND (lead_id = $2 OR id::text = $2)
             RETURNING id`,
            [
                req.session.userId,
                req.params.leadId
            ]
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

// ===============================
// 404
// ===============================

app.use((req, res) => {
    if (req.path.startsWith("/api/")) {
        return res.status(404).json({
            message: "API route not found"
        });
    }

    res.status(404).send("Page not found");
});

// ===============================
// ERROR HANDLER
// ===============================

app.use((error, req, res, next) => {
    console.error("Unexpected server error:", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        message: "Something went wrong"
    });
});

// ===============================
// START SERVER
// ===============================

// Vercel uses the exported Express app.
// Local development starts the server normally.

module.exports = app;

if (!process.env.VERCEL) {
    databaseReady
        .then(() => {
            app.listen(PORT, () => {
                console.log(
                    `PermitPulse running at http://localhost:${PORT}`
                );
            });
        })
        .catch((error) => {
            console.error("Could not start PermitPulse:", error);
            process.exit(1);
        });
}
