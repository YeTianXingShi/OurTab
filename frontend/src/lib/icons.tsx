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
  '#D97757',
  '#6B8E78',
  '#5B7FA6',
  '#7A82AB',
  '#C96A7B',
  '#D46B82',
  '#4E9A8E',
  '#4D8EC4',
  '#C88A4B',
  '#7D73A8',
  '#8E857B',
  '#B86B4B',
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
