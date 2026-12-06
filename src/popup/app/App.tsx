import React, { FC, useEffect, useRef, useState } from 'react'
import './popup.css'
import {
  Box,
  Button,
  Chip,
  Container,
  Divider,
  IconButton,
  Paper,
  Snackbar,
  SnackbarCloseReason,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'

import { ThemeProvider } from '@emotion/react'
import { theme } from '@src/shared/utils/react'
import { ContentCopyIcon, GitHubIcon, OpenInNewIcon } from '@src/shared/utils/icons'
import { LogoTitleBar } from '@src/shared/components/LogoTitleBar'
import { DEFAULT_AI_SETTINGS, AiSettings } from '@src/shared/utils/ai'
import { fileToLocalStorage } from '@src/shared/utils/file'

const EMAIL_ADDRESS = 'badeshalom@gmail.com'

export const App: FC<{}> = () => {
  const [snackbarOpen, setSnackbarOpen] = useState<boolean>(false)
  const [snackbarMessage, setSnackbarMessage] = useState<string>('')
  const [aiSettings, setAiSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS)
  // Snapshot of the last-persisted settings: `dirty` compares against it so
  // the Save button reflects unsaved edits (the classic trap: change resume
  // text / API key, forget Save, Apply All runs on stale settings).
  const [savedSettings, setSavedSettings] = useState<AiSettings | null>(null)
  const resumeFileRef = useRef<HTMLInputElement>(null)
  const handleCloseSnackbar = (
    event: React.SyntheticEvent | Event,
    reason?: SnackbarCloseReason
  ) => {
    setSnackbarOpen(false)
  }
  const notify = (msg: string) => {
    setSnackbarMessage(msg)
    setSnackbarOpen(true)
  }

  useEffect(() => {
    chrome.storage.local.get('aiSettings').then((stored) => {
      if (stored.aiSettings) {
        setAiSettings({ ...DEFAULT_AI_SETTINGS, ...stored.aiSettings })
        setSavedSettings({ ...DEFAULT_AI_SETTINGS, ...stored.aiSettings })
      } else {
        setSavedSettings({ ...DEFAULT_AI_SETTINGS })
      }
    })
  }, [])

  const dirty =
    savedSettings !== null &&
    JSON.stringify(aiSettings) !== JSON.stringify(savedSettings)

  const saveAiSettings = async () => {
    await chrome.storage.local.set({ aiSettings })
    setSavedSettings({ ...aiSettings })
    notify('Saved ✓')
  }

  const onResumeFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const stored = await fileToLocalStorage(file)
      // Auto-extract text from the uploaded resume so the AI can fill the
      // form even if the user never pasted text into the "Resume text" box.
      // (PDF via pdfjs, text via FileReader; others fall back silently.)
      let extracted = ''
      try {
        if (/\.pdf$/i.test(file.name)) {
          extracted = await extractPdfText(file)
        } else if (/\.docx$/i.test(file.name)) {
          extracted = await extractDocxText(file)
        } else if (/\.rtf$/i.test(file.name)) {
          extracted = extractRtfText(await file.text())
        } else if (/\.(txt|md)$/i.test(file.name)) {
          extracted = await file.text()
        } else {
          extracted = ''
        }
      } catch {}
      setAiSettings((prev) => ({
        ...prev,
        resumeFile: stored,
        resumeText: extracted || prev.resumeText,
      }))
      notify(
        `Resume saved: ${file.name}${
          extracted ? ' (text extracted ✓)' : ' — paste text manually'
        }`
      )
    } catch (e) {
      notify('Could not read that file.')
    }
  }

  const removeResumeFile = () => {
    setAiSettings((prev) => ({ ...prev, resumeFile: null }))
  }

  // .docx text extraction via mammoth's browser build (dynamic chunk so the
  // popup bundle stays lean; same lazy pattern as pdfjs below).
  const extractDocxText = async (file: File): Promise<string> => {
    try {
      // @ts-ignore – 'mammoth/mammoth.browser' has no bundled type entry
      const mammoth = await import(/* webpackChunkName: "mammoth" */ 'mammoth/mammoth.browser')
      const arrayBuffer = await file.arrayBuffer()
      const result = await mammoth.extractRawText({ arrayBuffer })
      const value = typeof result === 'string' ? result : result?.value || ''
      return String(value).replace(/ {2,}/g, ' ').trim()
    } catch (e) {
      console.error('[jaf] docx extraction failed:', e)
      return ''
    }
  }

  // .rtf is plain text wrapped in control words — strip the escapes:
  // decode \\uNNNN / \\'hh first, then drop control groups/words.
  const extractRtfText = (rtf: string): string => {
    return rtf
      .replace(/\\u(-?\d+)\s?/g, (_, n: string) => String.fromCharCode(Number(n)))
      .replace(/\\'([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\{\\[^{}]*\}/g, ' ')
      .replace(/\\[a-z]+-?\d* ?/gi, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  // PDF text extraction via pdfjs-dist (handles CID/hex-encoded fonts that a
    // regex scanner can't decode). Worker ships as dist/pdf.worker.min.mjs.
    const extractPdfText = async (file: File): Promise<string> => {
      try {
        const { getDocument, GlobalWorkerOptions } = await import(
          /* webpackChunkName: "pdfjs" */ 'pdfjs-dist'
        )
        GlobalWorkerOptions.workerSrc = chrome.runtime.getURL(
          'pdf.worker.min.mjs'
        )
        const data = await file.arrayBuffer()
        const loadingTask = getDocument({ data })
        const doc = await loadingTask.promise
        const parts: string[] = []
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p)
          const content = await page.getTextContent()
          const line = content.items
            .map((it: any) => (typeof it.str === 'string' ? it.str : ''))
            .join(' ')
          if (line.trim()) parts.push(line)
        }
        try {
          await loadingTask.destroy()
        } catch {}
        return parts.join('\n').replace(/ {2,}/g, ' ').trim()
      } catch (e) {
        console.error('[jaf] PDF extraction failed:', e)
        return ''
      }
    }

  return (
    <ThemeProvider theme={theme}>
      <Box pb={'1em'}>
        <LogoTitleBar>Job App Filler</LogoTitleBar>
      </Box>
      <Box component={'main'}>
        <Container sx={{ my: 2 }}>
          <Paper elevation={1} sx={{ p: 1.5, mb: 2, bgcolor: 'primary.light' }}>
            <Typography variant="body2" color="primary.contrastText">
              <strong>✨ Apply All</strong> fills every field on the page in one
              click — including attaching your resume file.
            </Typography>
          </Paper>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Open a job application and press the <strong>Apply All</strong>{' '}
            button (bottom-right of the page).
          </Typography>
          <Stack direction={'row'} spacing={1}>
            <Button
              variant="outlined"
              onClick={() => {
                chrome.tabs.query(
                  { active: true, currentWindow: true },
                  (tabs) => {
                    chrome.tabs
                      .sendMessage(tabs[0].id, {
                        type: 'SHOW_WHATS_NEW',
                      })
                      .catch((err) => {
                        setSnackbarMessage('Only works on workday sites.')
                        setSnackbarOpen(true)
                      }),
                      () => {}
                  }
                )
              }}
            >
              what's new?
            </Button>
            <Button
              variant="outlined"
              href="https://youtu.be/JYMATq9siIY"
              target="_blank"
              endIcon={<OpenInNewIcon />}
            >
              Tutorial
            </Button>
          </Stack>
          <Divider sx={{ my: 2 }} />
          <Typography variant="h5" sx={{ mt: 2, mb: 1 }}>
            Resume file
          </Typography>
          <Typography mb={1} variant="body2">
            Upload your resume — Apply All attaches it to file-upload fields
            (resume, cover letter) automatically.
          </Typography>
          <input
            ref={resumeFileRef}
            type="file"
            accept=".pdf,.doc,.docx,.txt,.rtf,.md"
            style={{ display: 'none' }}
            onChange={onResumeFilePicked}
          />
          {aiSettings.resumeFile ? (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Chip
                label={aiSettings.resumeFile.name}
                size="small"
                color="success"
                onDelete={removeResumeFile}
              />
            </Stack>
          ) : (
            <Button
              variant="outlined"
              onClick={() => resumeFileRef.current?.click()}
              fullWidth
              sx={{ mb: 1 }}
            >
              Upload resume…
            </Button>
          )}
          <Divider sx={{ my: 2 }} />
          <Typography variant="h5" sx={{ mt: 2, mb: 1 }}>
            Resume text
          </Typography>
          <TextField
            label="Resume text"
            multiline
            minRows={6}
            fullWidth
            size="small"
            value={aiSettings.resumeText}
            onChange={(e) =>
              setAiSettings({ ...aiSettings, resumeText: e.target.value })
            }
            placeholder="Paste the text of your resume here (name, email, experience, education, skills, links...)"
            sx={{ mb: 1 }}
          />
          <TextField
            label="API base URL"
            fullWidth
            size="small"
            value={aiSettings.apiBase}
            onChange={(e) =>
              setAiSettings({ ...aiSettings, apiBase: e.target.value })
            }
            placeholder="https://freeinference.org/v1/chat/completions"
            sx={{ mb: 1 }}
          />
          <TextField
            label="Model"
            fullWidth
            size="small"
            value={aiSettings.model}
            onChange={(e) =>
              setAiSettings({ ...aiSettings, model: e.target.value })
            }
            placeholder="deepseek-v4-flash"
            sx={{ mb: 1 }}
          />
          <TextField
            label="API key"
            fullWidth
            size="small"
            type="password"
            value={aiSettings.apiKey}
            onChange={(e) =>
              setAiSettings({ ...aiSettings, apiKey: e.target.value })
            }
            placeholder="sk-..."
            sx={{ mb: 1 }}
          />
          <Button
            variant="contained"
            onClick={saveAiSettings}
            fullWidth
            disabled={!dirty}
          >
            {dirty ? 'Save changes •' : 'Saved ✓'}
          </Button>
          <Divider sx={{ my: 2 }} />
          <Typography variant="h5" sx={{ mt: 2, mb: 1 }}>
            Features
          </Typography>
          <Typography mb={1}>One-click Apply All on any ATS form.</Typography>
          <Typography mb={1}>Resume file + resume text autofill. Free, no login.</Typography>
          <Typography mb={1}>
            Your data is stored locally, on your browser and isn't sent{' '}
            <em>anywhere</em> (except the optional AI request you configure).
          </Typography>
          <Divider sx={{ my: 2 }} />
          <Box my={1}>
            <Button
              target="_blank"
              href="https://github.com/ogungbadeshalom/job-app-filler"
              startIcon={<GitHubIcon />}
              variant="outlined"
            >
              Contribute
            </Button>
          </Box>
          <Box sx={{ mt: 2 }}>
            <Tooltip title={EMAIL_ADDRESS}>
              <Button
                href={'mailto:' + EMAIL_ADDRESS}
                size="small"
                variant="text"
                target="_blank"
              >
                Contact
              </Button>
            </Tooltip>
            <Tooltip title="Copy email address">
              <IconButton
                size={'small'}
                onClick={() => {
                  navigator.clipboard.writeText(EMAIL_ADDRESS)
                  setSnackbarMessage('Copied.')
                  setSnackbarOpen(true)
                }}
              >
                <ContentCopyIcon />
              </IconButton>
            </Tooltip>
          </Box>
        </Container>
        <Snackbar
          open={snackbarOpen}
          autoHideDuration={2000}
          onClose={handleCloseSnackbar}
          message={snackbarMessage}
        />
      </Box>
    </ThemeProvider>
  )
}