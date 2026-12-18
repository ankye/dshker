import { readFile } from 'node:fs/promises'
import nodePath from 'node:path'
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const overlayPath = nodePath.join(
  __dirname,
  '../../../resources/dsh-launcher-verbose-logging.patch.yml'
)
const forcedBrowseAuthority = 'directory-picker.launcher.invalid'
const rootsPluginName = 'dshker-directory-roots'
const rootsPluginFile = 'dshker-directory-roots.mjs'

const overlaySchema = DEFAULT_SCHEMA.extend([
  new Type('tag:yaml.org,2002:js', {
    kind: 'scalar',
    construct: (data: string) => data
  })
])

/** The DSH patch loader evaluates `!!js` expressions against its Context. */
async function overlayPatches(): Promise<Array<Record<string, unknown>>> {
  const source = await readFile(overlayPath, 'utf8')
  return load(source, { schema: overlaySchema }) as Array<Record<string, unknown>>
}

/** Every entry the overlay inserts, across its insert lists. */
async function insertedEntries(): Promise<Array<{ id: string; name: string }>> {
  const patches = await overlayPatches()
  return patches.flatMap(
    (patch) => (patch.insert as Array<{ id: string; name: string }> | undefined) ?? []
  )
}

/**
 * The overlay the Launcher passes to `dsh web --patch`. A paired computer opens
 * this DSH over P2P, so the directory picker must render in the requesting page
 * rather than as a native chooser on this computer's screen.
 */
describe('Launcher DSH Web overlay', () => {
  it('keeps the adaptive directory picker active and selects its browse backend', async () => {
    const patches = await overlayPatches()
    expect(patches.some((patch) => patch.id === 'directory-picker')).toBe(false)
    expect(patches).toContainEqual({
      id: 'connection',
      config: {
        trustedHosts: `ctx.webStartup.trustedHosts.concat(['${forcedBrowseAuthority}'])`
      }
    })
    const inserted = await insertedEntries()
    expect(inserted.map((entry) => entry.name)).not.toContain(
      '@deepseek-ai/dsh-host-directory-picker-browse'
    )
    expect(inserted.map((entry) => entry.name)).not.toContain(
      '@deepseek-ai/dsh-client-ui-directory-picker-browse'
    )
    expect(inserted.map((entry) => entry.name)).not.toContain(
      '@deepseek-ai/dsh-host-directory-picker-native'
    )
  })

  it('inserts the Launcher disk-root plugin by a path beside the overlay', async () => {
    const entries = await insertedEntries()
    const row = entries.find((entry) => entry.id === rootsPluginName)
    // The relative name is resolved against the overlay file's own directory by
    // DSH's patch loader, so the plugin must be named relative to that file.
    expect(row?.name).toBe(`./${rootsPluginFile}`)

    const plugin = await readFile(
      nodePath.join(nodePath.dirname(overlayPath), rootsPluginFile),
      'utf8'
    )
    expect(plugin).toContain(`export const name = '${rootsPluginName}'`)
    expect(plugin).toMatch(/export const inject = \['directoryPicker'\]/u)
    expect(plugin).toContain('export function apply(ctx)')
  })

  it('ships the overlay and the plugin as sibling application resources', async () => {
    const manifest = JSON.parse(
      await readFile(nodePath.join(__dirname, '../../../package.json'), 'utf8')
    ) as { build: { extraResources: Array<{ from: string; to?: string }> } }
    const shipped = manifest.build.extraResources.map((entry) => entry.from)
    // Packaging keeps the relative geometry the overlay relies on: both files
    // land beside each other in the application resources directory.
    expect(shipped).toContain('resources/dsh-launcher-verbose-logging.patch.yml')
    expect(shipped).toContain(`resources/${rootsPluginFile}`)
  })
})
