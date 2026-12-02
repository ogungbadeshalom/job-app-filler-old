import React, { FC } from 'react'
import { createRoot } from 'react-dom/client'

import { Box, Grid, ThemeProvider } from '@mui/material'
import { theme } from '@src/shared/utils/react'
import { ContextProvider } from './AppContext'

import { BaseFormInput } from './services/formFields/baseFormInput'
import { FieldWidgetButtons } from './FieldWidget/FieldWidgetButtons'

const Main: FC = () => {
  return (
    <ThemeProvider theme={theme}>
      <Box my={'4px'}>
        <Grid container spacing={1} alignItems="center">
          <Grid item>
            {/* Logo intentionally removed here: its "jaf" text lands inside the
                field container on classic Greenhouse/Workday and gets picked up
                by innerText-based field readers, corrupting saved answers. */}
            <FieldWidgetButtons />
          </Grid>
        </Grid>
      </Box>
    </ThemeProvider>
  )
}

export const App: React.FC<{
  backend: BaseFormInput<any>
}> = ({ backend }) => {
  return (
    <ContextProvider backend={backend}>
      <Main />
    </ContextProvider>
  )
}

export const attachReactApp = (
  app: React.ReactNode,
  inputContainer: HTMLElement
) => {
  // cant just append the react app to the root element...
  // it makes the element disappear
  const rootElement = document.createElement('div')
  inputContainer.insertBefore(rootElement, inputContainer.lastChild)
  createRoot(rootElement).render(app)
}
