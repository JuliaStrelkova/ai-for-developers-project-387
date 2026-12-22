import { Container } from '@mantine/core'
import type { ReactNode } from 'react'

// Pages render inside the layout's flex column, where a centered Container would shrink to its content.
export default function Page({ children }: { children: ReactNode }) {
  return (
    <Container size="lg" py="xl" w="100%">
      {children}
    </Container>
  )
}
