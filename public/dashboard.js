
// ==========================================
// PERMITPULSE — DASHBOARD
// ==========================================

document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // ELEMENTS
    // ==========================================

    const signalList = document.getElementById("signalList");
    const searchInput = document.getElementById("signalSearch");
    const typeFilter = document.getElementById("typeFilter");
    const priorityFilter = document.getElementById("priorityFilter");
    const emptyState = document.getElementById("emptyState");

    const savedList = document.getElementById("savedList");
    const savedCounter = document.getElementById("savedCounter");

    const totalSignals = document.getElementById("totalSignals");
    const highSignals = document.getElementById("highSignals");
    const savedSignals = document.getElementById("savedSignals");

    // Modal
    const modal = document.getElementById("projectModal");
    const modalClose = document.getElementById("modalClose");

    const modalTitle = document.getElementById("modalTitle");
    const modalCategory = document.getElementById("modalCategory");
    const modalPriority = document.getElementById("modalPriority");
    const modalLocation = document.getElementById("modalLocation");
    const modalDescription = document.getElementById("modalDescription");
    const modalTags = document.getElementById("modalTags");
    const modalReason = document.getElementById("modalReason");
    const leadStatus = document.getElementById("leadStatus");

    // ==========================================
    // STORAGE
    // ==========================================

    const SAVED_KEY = "permitpulse_saved_leads";
    const STATUS_KEY = "permitpulse_lead_statuses";

    function readStorage(key, fallback) {
        try {
            const value = localStorage.getItem(key);
            return value ? JSON.parse(value) : fallback;
        } catch {
            return fallback;
        }
    }

    function writeStorage(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
            console.error("PermitPulse storage error:", error);
        }
    }

    let savedIds = readStorage(SAVED_KEY, []);
    let statuses = readStorage(STATUS_KEY, {});
    let activeCard = null;

    // Get cards already present in HTML
    let signalCards = Array.from(
        document.querySelectorAll(".signal-card")
    );

    // ==========================================
    // OPPORTUNITY EXPLANATIONS
    // ==========================================

    const reasons = {
        retail:
            "Retail projects may require storefront branding, illuminated identification, promotional displays and exterior signage. These are potential needs, not confirmed requirements.",

        commercial:
            "Commercial buildings may require building identification, tenant directories, lobby branding and wayfinding. These are potential opportunities to verify.",

        hospitality:
            "Hospitality developments may need exterior branding, guest navigation, reception branding and directional signage. Actual requirements remain unverified.",

        healthcare:
            "Healthcare facilities may need directional systems, department identification, reception branding and exterior signage. These are inferred possibilities.",

        education:
            "Educational campuses may need campus identification, building labels, wayfinding and facility signage. These are inferred possibilities."
    };

    // ==========================================
    // STATUS BADGES
    // ==========================================

    function addStatusBadge(card) {

        let badge = card.querySelector(".lead-status-badge");

        if (!badge) {
            badge = document.createElement("span");
            badge.className = "lead-status-badge";

            const header =
                card.querySelector(".signal-card-header") ||
                card.querySelector(".signal-card-top") ||
                card;

            header.appendChild(badge);
        }

        const status = statuses[card.dataset.id] || "New";

        badge.textContent = status.toUpperCase();

        badge.style.cssText = `
             display: inline-block;
             margin-top: 8px;
             padding: 5px 9px;
             border: 1px solid rgba(184,255,101,0.2);
             border-radius: 4px;
             color: #B8FF65;
             background: rgba(184,255,101,0.06);
             font-family: monospace;
             font-size: 9px;
             letter-spacing: 1px;
         `;
    }

    function updateAllStatusBadges() {
        signalCards.forEach(addStatusBadge);
    }

    // ==========================================
    // DASHBOARD STATS
    // ==========================================

    function updateStats() {

        if (totalSignals) {
            totalSignals.textContent =
                String(signalCards.length).padStart(2, "0");
        }

        if (highSignals) {
            const count = signalCards.filter(
                card => card.dataset.priority === "high"
            ).length;

            highSignals.textContent =
                String(count).padStart(2, "0");
        }

        if (savedSignals) {
            savedSignals.textContent =
                String(savedIds.length).padStart(2, "0");
        }
    }

    // ==========================================
    // SEARCH AND FILTERS
    // ==========================================

    function filterSignals() {

        const searchTerm = searchInput
            ? searchInput.value.trim().toLowerCase()
            : "";

        const selectedType = typeFilter
            ? typeFilter.value
            : "all";

        const selectedPriority = priorityFilter
            ? priorityFilter.value
            : "all";

        let visibleCount = 0;

        signalCards.forEach(card => {

            const title =
                (card.dataset.title || "").toLowerCase();

            const location =
                (card.dataset.location || "").toLowerCase();

            const type = card.dataset.type;
            const priority = card.dataset.priority;

            const matchesSearch =
                title.includes(searchTerm) ||
                location.includes(searchTerm);

            const matchesType =
                selectedType === "all" ||
                type === selectedType;

            const matchesPriority =
                selectedPriority === "all" ||
                priority === selectedPriority;

            const visible =
                matchesSearch &&
                matchesType &&
                matchesPriority;

            card.style.display = visible ? "" : "none";

            if (visible) visibleCount++;
        });

        if (emptyState) {
            emptyState.hidden = visibleCount > 0;
        }

        if (signalList) {
            signalList.style.display =
                visibleCount === 0 ? "none" : "";
        }
    }

    if (searchInput) {
        searchInput.addEventListener("input", filterSignals);
    }

    if (typeFilter) {
        typeFilter.addEventListener("change", filterSignals);
    }

    if (priorityFilter) {
        priorityFilter.addEventListener("change", filterSignals);
    }

    // ==========================================
    // SAVED LEADS
    // ==========================================

    function renderSavedLeads() {

        if (!savedList) return;

        savedList.innerHTML = "";

        const validCards = signalCards.filter(card =>
            savedIds.includes(card.dataset.id)
        );

        savedIds = validCards.map(card => card.dataset.id);

        writeStorage(SAVED_KEY, savedIds);

        if (savedCounter) {
            savedCounter.textContent =
                `${validCards.length} SAVED`;
        }

        if (validCards.length === 0) {

            const empty = document.createElement("div");

            empty.className = "saved-empty";

            empty.innerHTML = `
                 <div class="saved-empty-icon">◇</div>
                 <h3>No saved projects yet</h3>
                 <p>Save promising signals above to build your shortlist.</p>
             `;

            savedList.appendChild(empty);
        }

        validCards.forEach(card => {

            const savedCard = document.createElement("article");
            savedCard.className = "saved-lead";

            const info = document.createElement("div");
            info.className = "saved-lead-info";

            const heading = document.createElement("h3");
            heading.textContent = card.dataset.title;

            const description = document.createElement("p");
            description.textContent =
                `${card.dataset.location}, Hyderabad · ${card.dataset.source || "Sample lead"
                }`;

            const statusLabel = document.createElement("p");
            statusLabel.textContent =
                `Status: ${statuses[card.dataset.id] || "New"}`;

            statusLabel.style.cssText = `
                 color: #B8FF65;
                 font-size: 11px;
                 margin-top: 6px;
             `;

            info.appendChild(heading);
            info.appendChild(description);
            info.appendChild(statusLabel);

            const removeButton = document.createElement("button");
            removeButton.className = "remove-saved";
            removeButton.textContent = "Remove";
            removeButton.dataset.removeSaved = card.dataset.id;

            savedCard.appendChild(info);
            savedCard.appendChild(removeButton);

            savedList.appendChild(savedCard);
        });

        signalCards.forEach(card => {

            const button = card.querySelector("[data-save]");

            if (!button) return;

            const isSaved = savedIds.includes(card.dataset.id);

            button.classList.toggle("saved", isSaved);
            button.textContent = isSaved ? "✓ Saved" : "+ Save lead";
            button.setAttribute("aria-pressed", String(isSaved));
        });

        updateStats();
    }

    function toggleSaved(id) {

        if (savedIds.includes(id)) {
            savedIds = savedIds.filter(item => item !== id);
        } else {
            savedIds.push(id);
        }

        writeStorage(SAVED_KEY, savedIds);
        renderSavedLeads();
    }

    // Use event delegation for save and remove buttons
    if (signalList) {
        signalList.addEventListener("click", event => {

            const saveButton = event.target.closest("[data-save]");

            if (saveButton) {
                event.stopPropagation();

                const card = saveButton.closest(".signal-card");

                if (card) {
                    toggleSaved(card.dataset.id);
                }

                return;
            }

            const card = event.target.closest(".signal-card");

            if (card && !event.target.closest("button")) {
                openModal(card);
            }
        });
    }

    if (savedList) {
        savedList.addEventListener("click", event => {

            const removeButton =
                event.target.closest("[data-remove-saved]");

            if (removeButton) {
                toggleSaved(removeButton.dataset.removeSaved);
            }
        });
    }

    // ==========================================
    // PROJECT DETAILS MODAL
    // ==========================================

    function openModal(card) {

        if (!modal) return;

        activeCard = card;

        if (modalTitle) {
            modalTitle.textContent =
                card.dataset.title || "Untitled project";
        }

        if (modalCategory) {
            modalCategory.textContent =
                (card.dataset.type || "project").toUpperCase();
        }

        if (modalLocation) {
            modalLocation.textContent =
                "⌖ " + (card.dataset.location || "Unknown location") +
                ", Hyderabad";
        }

        if (modalDescription) {

            const description =
                card.querySelector(".signal-description");

            modalDescription.textContent = description
                ? description.textContent.trim()
                : "Potential signage opportunity.";
        }

        if (modalReason) {
            modalReason.textContent =
                reasons[card.dataset.type] ||
                "This project may present a potential signage opportunity. Verify the project and requirements independently.";
        }

        if (modalPriority) {

            const priority = card.dataset.priority;

            modalPriority.textContent =
                priority === "high"
                    ? "HIGH POTENTIAL"
                    : "MEDIUM POTENTIAL";

            modalPriority.className =
                "priority " + (priority || "medium");
        }

        if (modalTags) {

            modalTags.innerHTML = "";

            card.querySelectorAll(".signal-tags span").forEach(tag => {

                const span = document.createElement("span");
                span.textContent = tag.textContent.trim();

                modalTags.appendChild(span);
            });
        }

        if (leadStatus) {
            leadStatus.value =
                statuses[card.dataset.id] || "New";
        }

        modal.hidden = false;
        document.body.style.overflow = "hidden";
    }

    function closeModal() {

        if (!modal) return;

        modal.hidden = true;
        document.body.style.overflow = "";
        activeCard = null;
    }

    if (modalClose) {
        modalClose.addEventListener("click", closeModal);
    }

    if (modal) {
        modal.addEventListener("click", event => {
            if (event.target === modal) {
                closeModal();
            }
        });
    }

    document.addEventListener("keydown", event => {

        if (
            event.key === "Escape" &&
            modal &&
            !modal.hidden
        ) {
            closeModal();
        }
    });

    // ==========================================
    // LEAD STATUS TRACKING
    // ==========================================

    if (leadStatus) {

        leadStatus.addEventListener("change", () => {

            if (!activeCard) return;

            statuses[activeCard.dataset.id] = leadStatus.value;

            writeStorage(STATUS_KEY, statuses);

            addStatusBadge(activeCard);
            renderSavedLeads();
        });
    }

    // ==========================================
    // SIDEBAR NAVIGATION
    // ==========================================

    const navItems = document.querySelectorAll(
        ".sidebar-nav .nav-item"
    );

    navItems.forEach(item => {

        item.addEventListener("click", () => {

            navItems.forEach(nav =>
                nav.classList.remove("active")
            );

            item.classList.add("active");
        });
    });

    // ==========================================
    // API — CREATE A SIGNAL CARD
    // ==========================================

    function createApiCard(signal) {

        const template = signalCards[0];

        if (!template) return null;

        const card = template.cloneNode(true);

        card.dataset.id = signal.id;
        card.dataset.title = signal.title;
        card.dataset.location = signal.location;
        card.dataset.type = signal.type;
        card.dataset.priority = signal.priority || "medium";
        card.dataset.source = signal.source || "API record";

        const title = card.querySelector("h3");

        if (title) {
            title.textContent = signal.title;
        }

        const description = card.querySelector(
            ".signal-description"
        );

        if (description) {
            description.textContent = signal.description;
        }

        const tags = card.querySelector(".signal-tags");

        if (tags) {
            tags.innerHTML = "";

            const tag = document.createElement("span");
            tag.textContent = "API RECORD";

            tags.appendChild(tag);
        }

        const priorityLabel = card.querySelector(".priority");

        if (priorityLabel) {
            priorityLabel.textContent =
                (signal.priority || "medium").toUpperCase();
        }

        // Add source label if possible
        const sourceLabel = document.createElement("p");

        sourceLabel.textContent =
            "Source: " + (signal.source || "API record");

        sourceLabel.style.cssText = `
             color: #85939D;
             font-size: 10px;
             margin-top: 8px;
         `;

        card.appendChild(sourceLabel);

        return card;
    }

    // ==========================================
    // API — LOAD SIGNALS
    // ==========================================

    async function loadApiSignals() {

        try {

            const response = await fetch("/api/signals");

            if (!response.ok) {
                throw new Error(
                    `API request failed: ${response.status}`
                );
            }

            const data = await response.json();
            const apiSignals = data.signals || [];

            apiSignals.forEach(signal => {

                // Prevent duplicates
                if (
                    signalCards.some(
                        card => card.dataset.id === signal.id
                    )
                ) {
                    return;
                }

                const card = createApiCard(signal);

                if (!card) return;

                if (signalList) {
                    signalList.appendChild(card);
                }

                signalCards.push(card);
                addStatusBadge(card);
            });

            updateStats();
            renderSavedLeads();
            filterSignals();

            console.log(
                `PermitPulse: loaded ${apiSignals.length} API signals`
            );

        } catch (error) {

            console.error("PermitPulse API error:", error);

        }
    }

    // ==========================================
    // INITIALIZE
    // ==========================================

    updateStats();
    updateAllStatusBadges();
    renderSavedLeads();
    filterSignals();

    // Fetch records from backend
    loadApiSignals();

});
