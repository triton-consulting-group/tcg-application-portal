'use client'

import { ChakraProvider, defaultSystem } from '@chakra-ui/react'
import { ColorModeProvider } from './color-mode'
//import { extendTheme} from "@chakra-ui/react"

export function Provider(props) {
  return (
    <ChakraProvider value={defaultSystem}>
      {/* The portal is designed for a light background; don't follow the OS dark mode */}
      <ColorModeProvider forcedTheme="light" {...props} />
    </ChakraProvider>
  )
}
