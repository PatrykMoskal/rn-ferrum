import { NitroModules } from 'react-native-nitro-modules'
import type { Bench } from './specs/Bench.nitro'
export const nitro = NitroModules.createHybridObject<Bench>('Bench')
