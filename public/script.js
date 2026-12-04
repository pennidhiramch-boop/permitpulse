// ==========================================
// PERMITPULSE — INTERACTIONS
// ==========================================

// Mobile navigation
const mobileMenuButton = document.getElementById("mobileMenu");
const navLinks = document.getElementById("navLinks");

if (mobileMenuButton && navLinks) {
    mobileMenuButton.addEventListener("click", () => {
        const isOpen = navLinks.classList.toggle("active");

        mobileMenuButton.setAttribute("aria-expanded", isOpen);
        mobileMenuButton.setAttribute(
            "aria-label",
            isOpen ? "Close menu" : "Open menu"
        );
    });

    // Close menu after clicking a navigation link
    navLinks.querySelectorAll("a").forEach((link) => {
        link.addEventListener("click", () => {
            navLinks.classList.remove("active");
            mobileMenuButton.setAttribute("aria-expanded", "false");
            mobileMenuButton.setAttribute("aria-label", "Open menu");
        });
    });

    // Close menu with Escape
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            navLinks.classList.remove("active");
            mobileMenuButton.setAttribute("aria-expanded", "false");
            mobileMenuButton.setAttribute("aria-label", "Open menu");
        }
    });
}

// ==========================================
// EARLY ACCESS FORM
// ==========================================

const earlyAccessForm = document.getElementById("earlyAccessForm");
const accessEmail = document.getElementById("accessEmail");
const accessMessage = document.getElementById("accessMessage");

if (earlyAccessForm && accessEmail && accessMessage) {
    earlyAccessForm.addEventListener("submit", (event) => {
        event.preventDefault();

        const email = accessEmail.value.trim();

        if (!email || !accessEmail.checkValidity()) {
            accessMessage.textContent = "Please enter a valid email address.";
            accessMessage.style.color = "#ff8585";
            return;
        }

        accessMessage.textContent =
            "You're on the demo! Email collection isn't connected yet.";
        accessMessage.style.color = "#B8FF65";

        earlyAccessForm.reset();
    });
}

// ==========================================
// FOOTER YEAR
// ==========================================

const yearElement = document.getElementById("year");

if (yearElement) {
    yearElement.textContent = new Date().getFullYear();
}