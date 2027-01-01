import { useQuery } from '@tanstack/react-query'
import { Typography } from 'antd'
import type { ReactNode } from 'react'
import { apiJson } from '../../api/client'
import { QueryBoundary } from '../QueryBoundary'

/** A read-only page: a title and the data of one GET. */
export function Loaded<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const query = useQuery({ queryKey: ['office', path], queryFn: () => apiJson<T>(path) })
  return <QueryBoundary query={query}>{children}</QueryBoundary>
}

export function OfficePage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <Typography.Title level={3}>{title}</Typography.Title>
      {children}
    </>
  )
}
