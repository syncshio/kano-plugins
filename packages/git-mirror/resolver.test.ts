import { describe, expect, it } from 'vitest'
import {
  buildMirrorStatusSummary,
  DEFAULT_GIT_MIRROR_CONFIG,
  isPrefixRuleSource,
  normalizeGitRepoKey,
  resolveGitUrlWithConfig,
  resolveRawUrlWithConfig,
  rewriteGithubGitUrl,
  rewriteRawGithubUrl,
  validateCustomMirrorRule,
  validateMirrorPrefix,
  type GitMirrorConfig
} from './resolver'

describe('git-mirror resolver engine', () => {
  it('uses the longest matching enabled prefix for git and raw, preserving tie order', () => {
    for (const [host, resolve] of [
      ['https://github.com', resolveGitUrlWithConfig],
      ['https://raw.githubusercontent.com', resolveRawUrlWithConfig]
    ] as const) {
      const config = {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        customRules: [
          { id: 'host', source: host + '/', mirror: 'https://all.example', enabled: true },
          { id: 'org', source: host + '/team/', mirror: 'https://org.example', enabled: true },
          { id: 'tie', source: host + '/team', mirror: 'https://tie.example', enabled: true },
          {
            id: 'disabled',
            source: host + '/team/project/',
            mirror: 'https://off.example',
            enabled: false
          }
        ]
      }
      expect(resolve(host + '/team/project/main', config)?.mirrorUrl).toBe(
        'https://org.example/project/main'
      )
      expect(config.customRules[0].id).toBe('host')
    }
  })

  it('matches official ComfyUI JiHuLab mirror across URL variants and preserves canonical URL', () => {
    const variants = [
      'https://github.com/comfyanonymous/ComfyUI',
      'https://github.com/comfyanonymous/ComfyUI.git',
      'https://github.com/ComfyAnonymous/comfyui/',
      'http://github.com/comfyanonymous/ComfyUI.git',
      'https://github.com/Comfy-Org/ComfyUI',
      'https://github.com/Comfy-Org/ComfyUI.git'
    ]
    for (const url of variants) {
      const res = resolveGitUrlWithConfig(url, DEFAULT_GIT_MIRROR_CONFIG)
      expect(res).toEqual({
        mirrorUrl: 'https://jihulab.com/hanamizuki/comfyui.git',
        canonicalUrl: url,
        label: 'ComfyUI（极狐镜像）',
        fallbackToOrigin: true
      })
    }
  })

  it('matches official ComfyUI-Manager and comfyui_controlnet_aux JiHuLab mirrors including upstream aliases', () => {
    const managerVariants = [
      'https://github.com/Comfy-Org/ComfyUI-Manager',
      'https://github.com/Comfy-Org/ComfyUI-Manager.git',
      'https://github.com/ltdrdata/ComfyUI-Manager',
      'https://github.com/ltdrdata/ComfyUI-Manager.git',
      'https://github.com/LTDRDATA/comfyui-manager/'
    ]
    for (const url of managerVariants) {
      expect(resolveGitUrlWithConfig(url, DEFAULT_GIT_MIRROR_CONFIG)).toEqual({
        mirrorUrl: 'https://jihulab.com/hunter0726/comfyui-manager.git',
        canonicalUrl: url,
        label: 'ComfyUI-Manager（极狐镜像）',
        fallbackToOrigin: true
      })
    }

    expect(
      resolveGitUrlWithConfig('https://github.com/ltdrdata/ComfyUI-Manager.git', {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        disabledOfficialIds: ['comfyui-manager-jihulab']
      })
    ).toBeNull()

    const controlnetAuxVariants = [
      'https://github.com/Fannovel16/comfyui_controlnet_aux',
      'https://github.com/Fannovel16/comfyui_controlnet_aux.git',
      'https://github.com/fannovel16/COMFYUI_CONTROLNET_AUX/'
    ]
    for (const url of controlnetAuxVariants) {
      expect(resolveGitUrlWithConfig(url, DEFAULT_GIT_MIRROR_CONFIG)).toEqual({
        mirrorUrl: 'https://jihulab.com/hunter0726/comfyui_controlnet_aux.git',
        canonicalUrl: url,
        label: 'comfyui_controlnet_aux（极狐镜像）',
        fallbackToOrigin: true
      })
    }

    expect(
      resolveGitUrlWithConfig('https://github.com/Fannovel16/comfyui_controlnet_aux.git', {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        disabledOfficialIds: ['comfyui-controlnet-aux-jihulab']
      })
    ).toBeNull()
  })

  it('returns null when disabled or official mirror entry is turned off', () => {
    expect(
      resolveGitUrlWithConfig('https://github.com/comfyanonymous/ComfyUI.git', {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        enabled: false
      })
    ).toBeNull()

    expect(
      resolveGitUrlWithConfig('https://github.com/comfyanonymous/ComfyUI.git', {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        disabledOfficialIds: ['comfyui-jihulab']
      })
    ).toBeNull()
  })

  it('prefers user custom exact repo rules over official catalog', () => {
    const config: GitMirrorConfig = {
      ...DEFAULT_GIT_MIRROR_CONFIG,
      customRules: [
        {
          id: 'r1',
          label: '内网 ComfyUI',
          source: 'https://github.com/comfyanonymous/ComfyUI',
          mirror: 'https://git.corp.internal/ai/comfyui.git',
          enabled: true
        }
      ]
    }

    const res = resolveGitUrlWithConfig('https://github.com/comfyanonymous/ComfyUI.git', config)
    expect(res).toEqual({
      mirrorUrl: 'https://git.corp.internal/ai/comfyui.git',
      canonicalUrl: 'https://github.com/comfyanonymous/ComfyUI.git',
      label: '内网 ComfyUI',
      fallbackToOrigin: true
    })
  })

  it('supports git-insteadOf prefix rules for organizations and hosts without double-rewriting', () => {
    const config: GitMirrorConfig = {
      ...DEFAULT_GIT_MIRROR_CONFIG,
      customRules: [
        {
          id: 'org-prefix',
          label: '组织镜像',
          source: 'https://github.com/ltdrdata/',
          mirror: 'https://jihulab.com/mirror-nodes/',
          enabled: true
        }
      ]
    }

    expect(isPrefixRuleSource('https://github.com/ltdrdata/')).toBe(true)
    expect(isPrefixRuleSource('https://github.com/ltdrdata/ComfyUI-Manager')).toBe(false)

    const res = resolveGitUrlWithConfig('https://github.com/ltdrdata/ComfyUI-Manager.git', config)
    expect(res?.mirrorUrl).toBe('https://jihulab.com/mirror-nodes/ComfyUI-Manager.git')
    expect(res?.canonicalUrl).toBe('https://github.com/ltdrdata/ComfyUI-Manager.git')

    // Already mirrored URL must not be rewritten again.
    expect(
      resolveGitUrlWithConfig('https://jihulab.com/mirror-nodes/ComfyUI-Manager.git', config)
    ).toBeNull()
  })

  it('rewrites unmatched GitHub repos with proxy-prefix or domain-replacement mirrors', () => {
    expect(
      rewriteGithubGitUrl('https://github.com/ltdrdata/ComfyUI-Manager.git', 'https://ghfast.top')
    ).toBe('https://ghfast.top/https://github.com/ltdrdata/ComfyUI-Manager.git')

    expect(
      rewriteGithubGitUrl(
        'https://github.com/ltdrdata/ComfyUI-Manager.git',
        'https://ghfast.top/https://github.com'
      )
    ).toBe('https://ghfast.top/https://github.com/ltdrdata/ComfyUI-Manager.git')

    expect(
      rewriteGithubGitUrl('https://github.com/ltdrdata/ComfyUI-Manager.git', 'https://kkgithub.com')
    ).toBe('https://kkgithub.com/ltdrdata/ComfyUI-Manager.git')

    expect(
      rewriteGithubGitUrl(
        'https://github.com/ltdrdata/ComfyUI-Manager.git',
        'https://github.moeyy.xyz'
      )
    ).toBe('https://github.moeyy.xyz/https://github.com/ltdrdata/ComfyUI-Manager.git')

    expect(
      rewriteGithubGitUrl(
        'https://github.com/ltdrdata/ComfyUI-Manager.git',
        'https://github.com.cnpmjs.org'
      )
    ).toBe('https://github.com.cnpmjs.org/ltdrdata/ComfyUI-Manager.git')

    const config: GitMirrorConfig = {
      ...DEFAULT_GIT_MIRROR_CONFIG,
      githubMirrorPrefix: 'https://ghfast.top'
    }
    // Official mirrors still hit JiHuLab before generic GitHub prefix.
    expect(
      resolveGitUrlWithConfig('https://github.com/comfyanonymous/ComfyUI.git', config)?.mirrorUrl
    ).toBe('https://jihulab.com/hanamizuki/comfyui.git')
    expect(
      resolveGitUrlWithConfig('https://github.com/ltdrdata/ComfyUI-Manager.git', config)?.mirrorUrl
    ).toBe('https://jihulab.com/hunter0726/comfyui-manager.git')
    expect(
      resolveGitUrlWithConfig('https://github.com/Fannovel16/comfyui_controlnet_aux.git', config)
        ?.mirrorUrl
    ).toBe('https://jihulab.com/hunter0726/comfyui_controlnet_aux.git')
    // Unmatched custom node falls through to generic GitHub prefix.
    expect(
      resolveGitUrlWithConfig('https://github.com/cubiq/ComfyUI_IPAdapter_plus.git', config)
        ?.mirrorUrl
    ).toBe('https://ghfast.top/https://github.com/cubiq/ComfyUI_IPAdapter_plus.git')
  })

  it('rewrites raw.githubusercontent.com with proxy prefixes and skips domain-replacement mirrors', () => {
    const rawUrl =
      'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/custom-node-list.json'

    expect(rewriteRawGithubUrl(rawUrl, 'https://ghfast.top')).toBe(`https://ghfast.top/${rawUrl}`)
    expect(rewriteRawGithubUrl(rawUrl, 'https://kkgithub.com')).toBeNull()

    expect(
      resolveRawUrlWithConfig(rawUrl, {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        githubMirrorPrefix: 'https://ghfast.top'
      })?.mirrorUrl
    ).toBe(`https://ghfast.top/${rawUrl}`)

    expect(
      resolveRawUrlWithConfig(rawUrl, {
        ...DEFAULT_GIT_MIRROR_CONFIG,
        githubMirrorPrefix: 'https://kkgithub.com'
      })
    ).toBeNull()

    // Subdomain reverse proxies (e.g. github.moeyy.xyz) support raw.githubusercontent.com too.
    expect(rewriteRawGithubUrl(rawUrl, 'https://github.moeyy.xyz')).toBe(
      `https://github.moeyy.xyz/${rawUrl}`
    )

    // Dedicated raw domain-replacement mirrors work and preserve query strings.
    const rawWithQuery = `${rawUrl}?token=abc`
    expect(rewriteRawGithubUrl(rawWithQuery, 'https://raw.kkgithub.com')).toBe(
      'https://raw.kkgithub.com/ltdrdata/ComfyUI-Manager/main/custom-node-list.json?token=abc'
    )
    expect(rewriteRawGithubUrl(rawWithQuery, 'https://raw.githubusercontents.com')).toBe(
      'https://raw.githubusercontents.com/ltdrdata/ComfyUI-Manager/main/custom-node-list.json?token=abc'
    )
    expect(
      rewriteRawGithubUrl(rawWithQuery, 'https://ghfast.top/https://raw.githubusercontent.com')
    ).toBe(
      'https://ghfast.top/https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/custom-node-list.json?token=abc'
    )
  })

  it('skips URLs containing embedded credentials and validates prefix inputs', () => {
    const config: GitMirrorConfig = {
      ...DEFAULT_GIT_MIRROR_CONFIG,
      githubMirrorPrefix: 'https://ghfast.top'
    }
    expect(
      resolveGitUrlWithConfig('https://ghp_secret@github.com/comfyanonymous/ComfyUI.git', config)
    ).toBeNull()
    expect(
      resolveRawUrlWithConfig(
        'https://user:pass@raw.githubusercontent.com/org/repo/main/list.json',
        config
      )
    ).toBeNull()

    expect(validateMirrorPrefix('')).toBeNull()
    expect(validateMirrorPrefix('https://ghfast.top')).toBeNull()
    expect(validateMirrorPrefix('ghfast.top')).toBeTruthy()
    expect(
      buildMirrorStatusSummary({
        ...DEFAULT_GIT_MIRROR_CONFIG,
        githubMirrorPrefix: 'ghfast.top'
      }).prefixMirror
    ).toBeUndefined()
  })

  it('ignores non-HTTP URLs and validates custom rules', () => {
    expect(normalizeGitRepoKey('git@github.com:comfyanonymous/ComfyUI.git')).toBeNull()
    expect(
      resolveGitUrlWithConfig(
        'git@github.com:comfyanonymous/ComfyUI.git',
        DEFAULT_GIT_MIRROR_CONFIG
      )
    ).toBeNull()
    expect(resolveGitUrlWithConfig('D:/local/repo', DEFAULT_GIT_MIRROR_CONFIG)).toBeNull()

    expect(validateCustomMirrorRule({ source: '', mirror: 'https://a.com' })).toBeTruthy()
    expect(validateCustomMirrorRule({ source: 'not-a-url', mirror: 'https://a.com' })).toBeTruthy()
    expect(
      validateCustomMirrorRule({
        source: 'https://github.com/a/b',
        mirror: 'https://github.com/a/b/'
      })
    ).toBeTruthy()
    expect(
      validateCustomMirrorRule({
        source: 'https://github.com/comfyanonymous/ComfyUI',
        mirror: 'https://jihulab.com/hanamizuki/comfyui.git'
      })
    ).toBeNull()
  })

  it('produces concise status summaries', () => {
    expect(buildMirrorStatusSummary(DEFAULT_GIT_MIRROR_CONFIG)).toEqual({
      enabled: true,
      summary: '已开启 · 3 条镜像规则',
      repoMirrorCount: 3,
      prefixMirror: undefined
    })

    expect(
      buildMirrorStatusSummary({
        ...DEFAULT_GIT_MIRROR_CONFIG,
        githubMirrorPrefix: 'https://ghfast.top'
      })
    ).toEqual({
      enabled: true,
      summary: '已开启 · 3 条镜像规则 + GitHub 前缀',
      repoMirrorCount: 3,
      prefixMirror: 'https://ghfast.top'
    })

    expect(buildMirrorStatusSummary({ ...DEFAULT_GIT_MIRROR_CONFIG, enabled: false }).summary).toBe(
      '已关闭（直连上游）'
    )
  })
})
