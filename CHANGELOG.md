# Changelog

All significant changes to this project will be documented in this file.

## [3.0.0] - 2026-12-02

### Added
- **Resume file upload**: attach your resume (PDF/DOCX/TXT) in the popup and Apply All attaches it to file-upload fields automatically (Greenhouse, Ashby, Workday).
- Labeled **✨ Apply All** floating button with live status ("Applied 13 fields ✓ + 1 file(s) ✓").
- Apply All now fills saved answers first, then asks AI only for missing fields.

### Changed
- Rewritten popup UI: one-click explainer, resume section, cleaner AI settings.
- Extension renamed to "Apply All - Job Application Autofiller".
- Per-field widget rows removed — fields render exactly as the ATS intended (no more inflated inputs).

### Fixed
- Apply All button missing on some boards: it now mounts before field registration and re-mounts when the ATS re-renders the DOM.
- Fields auto-filling with "jaf" text on refresh (per-field logo was being read as a field value).

## [2.1.3] - 2026-12-01

### Added
- Initial public release on this repository.
- Complete ATS autofill for Workday and Greenhouse application forms.
- Per-field answer database stored entirely in local browser storage.
- One-click autofill and save-current-value widgets on every fillable input.

### Changed
- Rebranded repository, documentation and metadata.
- Popup contact and contribution links updated.

### Fixed
- —