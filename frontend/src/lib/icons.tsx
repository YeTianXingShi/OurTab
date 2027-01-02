import React from 'react'
import {
  ForkKnife,
  Basket,
  House,
  Train,
  ShoppingBag,
  Heart,
  Stethoscope,
  AirplaneTilt,
  Gift,
  BookOpen,
  Tag,
  Briefcase,
  TrendUp,
  Sparkle,
  Coffee,
  GameController,
  PawPrint,
  DeviceMobile,
  TShirt,
  Barbell,
  MusicNotes,
  Car,
  Baby,
  Receipt,
  Package,
  HardDrives,
  type IconProps,
} from '@phosphor-icons/react'

const ICON_MAP: Record<string, React.ComponentType<IconProps>> = {
  utensils: ForkKnife,
  'shopping-basket': Basket,
  home: House,
  'train-front': Train,
  'shopping-bag': ShoppingBag,
  heart: Heart,
  stethoscope: Stethoscope,
  plane: AirplaneTilt,
  gift: Gift,
  'book-open': BookOpen,
  tag: Tag,
  briefcase: Briefcase,
  'trending-up': TrendUp,
  sparkles: Sparkle,
  coffee: Coffee,
  gamepad: GameController,
  paw: PawPrint,
  smartphone: DeviceMobile,
  shirt: TShirt,
  dumbbell: Barbell,
  music: MusicNotes,
  car: Car,
  baby: Baby,
  receipt: Receipt,
  package: Package,
  'hard-drives': HardDrives,
}

export const AVATAR_OPTIONS = ['🍑', '🥑', '🍊', '🍓', '🐻', '🐱', '🐶', '🦊', '🐰', '🐼', '🌻', '🌙']

export function CategoryIcon({
  name,
  size = 18,
  color,
  weight = 'duotone',
}: {
  name?: string
  size?: number
  color?: string
  weight?: IconProps['weight']
}) {
  const Icon = (name && ICON_MAP[name]) || Tag
  return (
    <span
      aria-hidden="true"
      style={{ color: color || 'currentColor', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}
    >
      <Icon size={size} weight={weight} />
    </span>
  )
}
