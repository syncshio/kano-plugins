import type { PluginApi } from '@syncshio/kano-plugin-sdk'
import type { GalleryLora } from './connect'

export interface GalleryRpcSampleParam {
  label: string
  value: string
}

export interface GalleryRpcSampleGroup {
  title: string
  values: GalleryRpcSampleParam[]
}

export interface GalleryRpcParsedMetadata {
  source_format: 'comfyui' | 'sd-webui' | 'novelai' | 'other' | 'none'
  positive?: string
  negative?: string
  models?: string[]
  loras?: GalleryLora[]
  samples?: GalleryRpcSampleGroup[]
  sampler?: string
  scheduler?: string
  steps?: string
  cfg?: string
  seed?: string
  node_types?: string[]
  node_count?: number
  has_workflow?: boolean
  raw_parameters?: string
  raw_metadata?: Record<string, string>
}

export interface GalleryRpcTag {
  id: number
  name: string
  color: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
  count: number
}

export interface GalleryRpcFileItem {
  path: string
  root_path: string
  dir_path: string
  rel_dir: string
  name: string
  ext: string
  kind: 'image' | 'video'
  size: number
  mod_time: string
  mod_time_unix: number
  width: number
  height: number
  source_format: 'comfyui' | 'sd-webui' | 'novelai' | 'other' | 'none'
  positive?: string
  negative?: string
  models?: string[]
  loras?: GalleryLora[]
  sampler?: string
  seed?: string
  has_workflow: boolean
  favorite: boolean
  note?: string
  tag_ids?: number[]
}

export interface GalleryRpcFileDetail {
  file: GalleryRpcFileItem
  metadata: GalleryRpcParsedMetadata
}

export interface GalleryRpcFolderSummary {
  name: string
  path: string
  rel_path: string
  direct_count: number
  recursive_count: number
  has_children: boolean
}

export interface GalleryRpcScanResult {
  total: number
  added: number
  updated: number
  removed: number
  duration_ms: number
  indexed_at: string
}

export interface GalleryRpcQueryRequest {
  roots: string[]
  dir?: string
  recursive?: boolean
  search?: string
  kind?: 'all' | 'image' | 'video'
  source_format?: 'all' | 'comfyui' | 'sd-webui' | 'novelai' | 'with-workflow' | 'none'
  model?: string
  sampler?: string
  orientation?: 'all' | 'portrait' | 'landscape' | 'square'
  favorite_only?: boolean
  tag_ids?: number[]
  date_range?: 'all' | 'today' | '7d' | '30d'
  sort?: 'latest' | 'oldest' | 'name-asc' | 'name-desc' | 'size-desc' | 'size-asc' | 'pixels-desc'
  limit?: number
  offset?: number
}

export interface GalleryRpcQueryResult {
  items: GalleryRpcFileItem[]
  total: number
  has_more: boolean
  folders: GalleryRpcFolderSummary[]
}

export interface GalleryRpcFacetCount {
  value: string
  count: number
}

export interface GalleryRpcFacetsResult {
  total: number
  favorite_count: number
  workflow_count: number
  sources: GalleryRpcFacetCount[]
  models: GalleryRpcFacetCount[]
  loras: GalleryRpcFacetCount[]
  samplers: GalleryRpcFacetCount[]
  tags: GalleryRpcTag[]
}

export interface GalleryRpcMoveResult {
  moved: Array<{ from: string; to: string }>
  failed: Array<{ path: string; error: string }>
}

export interface GalleryRpcTrashResult {
  succeeded: string[]
  failed: Array<{ path: string; error: string }>
}

export function hasGalleryRpc(api: PluginApi | undefined): boolean {
  return typeof api?.gallery?.scan === 'function'
}

export function galleryScan(api: PluginApi, roots: string[], force = false) {
  return api.gallery.scan(roots, force)
}

export function galleryQuery(api: PluginApi, req: GalleryRpcQueryRequest) {
  return api.gallery.query(req) as Promise<GalleryRpcQueryResult>
}

export function galleryTree(api: PluginApi, root: string) {
  return api.gallery.tree(root)
}

export function galleryFacets(
  api: PluginApi,
  params: { roots: string[]; dir?: string; recursive?: boolean }
) {
  return api.gallery.facets(params) as Promise<GalleryRpcFacetsResult>
}

export function galleryGetDetail(api: PluginApi, path: string) {
  return api.gallery.getDetail(path) as Promise<GalleryRpcFileDetail>
}

export function gallerySetFavorite(api: PluginApi, paths: string[], favorite: boolean) {
  return api.gallery.setFavorite(paths, favorite)
}

export function gallerySetNote(api: PluginApi, path: string, note: string) {
  return api.gallery.setNote(path, note)
}

export function galleryListTags(api: PluginApi, roots?: string[]) {
  return api.gallery.listTags(roots)
}

export function galleryCreateTag(
  api: PluginApi,
  name: string,
  color: GalleryRpcTag['color'] = 'neutral'
) {
  return api.gallery.createTag(name, color)
}

export function galleryUpdateTag(
  api: PluginApi,
  id: number,
  name: string,
  color: GalleryRpcTag['color'] = 'neutral'
) {
  return api.gallery.updateTag(id, name, color)
}

export function galleryDeleteTag(api: PluginApi, id: number) {
  return api.gallery.deleteTag(id)
}

export function galleryTagFiles(
  api: PluginApi,
  paths: string[],
  addTagIds?: number[],
  removeTagIds?: number[]
) {
  return api.gallery.tagFiles(paths, addTagIds, removeTagIds)
}

export function galleryRenameFile(api: PluginApi, path: string, newName: string) {
  return api.gallery.renameFile(path, newName)
}

export function galleryMoveFiles(
  api: PluginApi,
  paths: string[],
  targetDir: string,
  copy = false,
  targetRoot?: string
) {
  return api.gallery.moveFiles(paths, targetDir, copy, targetRoot)
}

export function galleryTrashFiles(api: PluginApi, paths: string[]) {
  return api.gallery.trashFiles(paths)
}
