import type { HybridObject } from 'react-native-nitro-modules'

export interface Item {
  id: number
  name: string
  x: number
  y: number
  active: boolean
}

export interface Bench extends HybridObject<{ ios: 'c++'; android: 'c++' }> {
  add(a: number, b: number): number
  addAsync(a: number, b: number): Promise<number>
  echoString(value: string): string
  echoItems(items: Item[]): Item[]
  touchBytes(data: ArrayBuffer): number
  touchBytesAsync(data: ArrayBuffer): Promise<number>
  makeBytes(size: number): ArrayBuffer
  countPrimes(limit: number): Promise<number>
  downscale(data: ArrayBuffer, width: number, height: number, factor: number): Promise<ArrayBuffer>
}
