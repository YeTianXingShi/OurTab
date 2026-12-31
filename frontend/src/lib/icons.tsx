import React from 'react'
import {
  Utensils,
  ShoppingBasket,
  Home,
  TrainFront,
  ShoppingBag,
  Heart,
  Stethoscope,
  Plane,
  Gift,
  BookOpen,
  Tag,
  Briefcase,
  TrendingUp,
  Sparkles,
  Coffee,
  Gamepad2,
  PawPrint,
  Smartphone,
  Shirt,
  Dumbbell,
  Music,
  Car,
  Baby,
  Receipt,
} from 'lucide-react'

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  utensils: Utensils,
  'shopping-basket': ShoppingBasket,
  home: Home,
  'train-front': TrainFront,
  'shopping-bag': ShoppingBag,
  heart: Heart,
  stethoscope: Stethoscope,
  plane: Plane,
  gift: Gift,
  'book-open': BookOpen,
  tag: Tag,
  briefcase: Briefcase,
  'trending-up': TrendingUp,
  sparkles: Sparkles,
  coffee: Coffee,
  gamepad: Gamepad2,
  paw: PawPrint,
  smartphone: Smartphone,
  shirt: Shirt,
  dumbbell: Dumbbell,
  music: Music,
  car: Car,
  baby: Baby,
  receipt: Receipt,
}

export const CATEGORY_ICON_OPTIONS = [
  'utensils',
  'coffee',
  'shopping-basket',
  'home',
  'train-front',
  'car',
  'shopping-bag',
  'shirt',
  'heart',
  'gamepad',
  'stethoscope',
  'plane',
  'gift',
  'book-open',
  'paw',
  'smartphone',
  'dumbbell',
  'music',
  'receipt',
  'tag',
]

export const CATEGORY_COLOR_OPTIONS = [
  '#7C5CDB',
  '#9B6CE8',
  '#5A72D6',
  '#C96A9B',
  '#D97757',
  '#2E8B75',
  '#4D8EC4',
  '#D46B82',
  '#C88A4B',
  '#6B8E78',
  '#8E85A8',
  '#B86B8B',
]

export const AVATAR_OPTIONS = ['🍑', '🥑', '🍊', '🍓', '🐻', '🐱', '🐶', '🦊', '🐰', '🐼', '🌻', '🌙']

export function CategoryIcon({
  name,
  size = 18,
  color,
}: {
  name?: string
  size?: number
  color?: string
}) {
  const Icon = (name && ICON_MAP[name]) || Tag
  return (
    <span style={{ color: color || 'currentColor', display: 'inline-flex', alignItems: 'center' }}>
      <Icon size={size} strokeWidth={2} />
    </span>
  )
}
