import type {
  GalleryFacetCount,
  GalleryFacetsResult,
  GalleryFileDetail,
  GalleryFileItem,
  GalleryFolderSummary,
  GalleryMoveResult,
  GalleryParsedMetadata,
  GalleryQueryRequest,
  GalleryQueryResult,
  GallerySampleGroup,
  GallerySampleParam,
  GalleryScanResult,
  GalleryTag,
  GalleryTagColor,
  GalleryTrashResult,
  PluginApi
} from '@syncshio/kano-plugin-sdk'

export type {
  GallerySampleParam as GalleryRpcSampleParam,
  GallerySampleGroup as GalleryRpcSampleGroup,
  GalleryParsedMetadata as GalleryRpcParsedMetadata,
  GalleryTag as GalleryRpcTag,
  GalleryFileItem as GalleryRpcFileItem,
  GalleryFileDetail as GalleryRpcFileDetail,
  GalleryFolderSummary as GalleryRpcFolderSummary,
  GalleryScanResult as GalleryRpcScanResult,
  GalleryQueryRequest as GalleryRpcQueryRequest,
  GalleryQueryResult as GalleryRpcQueryResult,
  GalleryFacetCount as GalleryRpcFacetCount,
  GalleryFacetsResult as GalleryRpcFacetsResult,
  GalleryMoveResult as GalleryRpcMoveResult,
  GalleryTrashResult as GalleryRpcTrashResult
}

export function hasGalleryRpc(api: PluginApi | undefined): boolean {
  return typeof api?.gallery?.scan === 'function'
}

export function galleryScan(api: PluginApi, roots: string[], force = false) {
  return api.gallery.scan(roots, force)
}

export function galleryQuery(api: PluginApi, req: GalleryQueryRequest) {
  return api.gallery.query(req)
}

export function galleryTree(api: PluginApi, root: string) {
  return api.gallery.tree(root)
}

export function galleryFacets(
  api: PluginApi,
  params: { roots: string[]; dir?: string; recursive?: boolean }
) {
  return api.gallery.facets(params)
}

export function galleryGetDetail(api: PluginApi, path: string) {
  return api.gallery.getDetail(path)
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

export function galleryCreateTag(api: PluginApi, name: string, color: GalleryTagColor = 'neutral') {
  return api.gallery.createTag(name, color)
}

export function galleryUpdateTag(
  api: PluginApi,
  id: number,
  name: string,
  color: GalleryTagColor = 'neutral'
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
