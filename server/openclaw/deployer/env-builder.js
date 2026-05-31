/**
 * 部署环境变量构建器
 */

function channelToVersion(channel) {
  if (channel === 'beta') return 'beta'
  if (channel === 'dev') return 'main'
  return 'latest'
}

function shellQ(v) {
  if (v === undefined || v === null) return "''"
  return "'" + String(v).replace(/'/g, "'\\''") + "'"
}

function buildAuthSnippets(authChoice, decrypted) {
  const { providerKey, customBaseUrl, customModelId, customApiKey, customCompatibility } = decrypted

  const providerMap = {
    'apiKey':            { envName: 'ANTHROPIC_API_KEY', flagTpl: '--anthropic-api-key "$ANTHROPIC_API_KEY"' },
    'openai-api-key':    { envName: 'OPENAI_API_KEY',    flagTpl: '--openai-api-key "$OPENAI_API_KEY"' },
    'gemini-api-key':    { envName: 'GEMINI_API_KEY',    flagTpl: '--gemini-api-key "$GEMINI_API_KEY"' },
    'zai-coding-global': { envName: 'ZAI_API_KEY',       flagTpl: '--zai-api-key "$ZAI_API_KEY"' },
    'zai-coding-cn':     { envName: 'ZAI_API_KEY',       flagTpl: '--zai-api-key "$ZAI_API_KEY"' },
    'zai-global':        { envName: 'ZAI_API_KEY',       flagTpl: '--zai-api-key "$ZAI_API_KEY"' },
    'zai-cn':            { envName: 'ZAI_API_KEY',       flagTpl: '--zai-api-key "$ZAI_API_KEY"' },
    'moonshot-api-key':  { envName: 'MOONSHOT_API_KEY',  flagTpl: '--moonshot-api-key "$MOONSHOT_API_KEY"' },
    'mistral-api-key':   { envName: 'MISTRAL_API_KEY',   flagTpl: '--mistral-api-key "$MISTRAL_API_KEY"' },
    'synthetic-api-key': { envName: 'SYNTHETIC_API_KEY', flagTpl: '--synthetic-api-key "$SYNTHETIC_API_KEY"' },
    'opencode-zen':      { envName: 'OPENCODE_API_KEY',  flagTpl: '--opencode-zen-api-key "$OPENCODE_API_KEY"' },
    'opencode-go':       { envName: 'OPENCODE_API_KEY',  flagTpl: '--opencode-go-api-key "$OPENCODE_API_KEY"' },
    'ollama':            { envName: null, flagTpl: '--accept-risk' },
    'skip':              { envName: null, flagTpl: '--accept-risk' },
  }

  if (authChoice === 'custom-api-key') {
    const envExports = customApiKey ? `export CUSTOM_API_KEY=${shellQ(customApiKey)}` : ''
    const flag = [
      `--custom-base-url ${shellQ(customBaseUrl)}`,
      `--custom-model-id ${shellQ(customModelId)}`,
      customApiKey ? '--custom-api-key "$CUSTOM_API_KEY"' : '',
      customCompatibility ? `--custom-compatibility ${shellQ(customCompatibility)}` : '',
    ].filter(Boolean).join(' ')
    return { envExports, flag }
  }

  const info = providerMap[authChoice]
  if (!info) return { envExports: '', flag: '' }
  const envExports = info.envName && providerKey ? `export ${info.envName}=${shellQ(providerKey)}` : ''
  return { envExports, flag: info.flagTpl }
}

/**
 * 构建部署环境变量字符串
 * @param {object} instance - openclaw_instances DB row
 * @param {object} decrypted - { gatewayToken, providerKey, customBaseUrl, ... }
 * @param {object} [opts] - 可选扩展参数
 * @param {string|null} [opts.adminDeviceId] - admin 后端设备 ID
 * @param {string|null} [opts.adminDevicePubKey] - admin 后端设备公钥（base64url Ed25519）
 * @returns {{ envBlock: string, onboardFlags: string }}
 */
export function buildDeploymentEnv(instance, decrypted, { adminDeviceId = null, adminDevicePubKey = null } = {}) {
  const version = instance.requested_version || channelToVersion(instance.channel)
  const { envExports, flag } = buildAuthSnippets(instance.auth_choice, decrypted)

  const lines = [
    `export OC_VERSION=${shellQ(version)}`,
    `export OC_INSTALL_METHOD=${shellQ(instance.install_method)}`,
    `export OC_GATEWAY_PORT=${shellQ(String(instance.gateway_port))}`,
    `export OC_GATEWAY_BIND=${shellQ(instance.gateway_bind)}`,
    `export OC_GATEWAY_AUTH_MODE=${shellQ(instance.gateway_auth_mode)}`,
    `export OC_GATEWAY_TOKEN=${shellQ(decrypted.gatewayToken)}`,
    `export OC_TAILSCALE_EXPOSE=${shellQ(instance.tailscale_serve)}`,
    `export OC_DAEMON_RUNTIME=${shellQ(instance.daemon_runtime)}`,
    `export OC_AUTH_CHOICE=${shellQ(instance.auth_choice)}`,
    envExports || '',
    `export OPENCLAW_GATEWAY_TOKEN="$OC_GATEWAY_TOKEN"`,
    adminDeviceId ? `export OC_ADMIN_DEVICE_ID=${shellQ(adminDeviceId)}` : '',
    adminDevicePubKey ? `export OC_ADMIN_DEVICE_PUBLIC_KEY=${shellQ(adminDevicePubKey)}` : '',
  ].filter(Boolean)

  const onboardFlags = [
    `--auth-choice "$OC_AUTH_CHOICE"`,
    flag,
    `--gateway-port "$OC_GATEWAY_PORT"`,
    `--gateway-bind "$OC_GATEWAY_BIND"`,
    `--gateway-auth "$OC_GATEWAY_AUTH_MODE"`,
    `--gateway-token "$OC_GATEWAY_TOKEN"`,
    `--tailscale "$OC_TAILSCALE_EXPOSE"`,
    `--daemon-runtime "$OC_DAEMON_RUNTIME"`,
    // --skip-health：daemon 刚启动时端口还未就绪，健康检查概率失败；
    // 我们在 verify 阶段用 --require-rpc --timeout 15000 自行验证
    '--install-daemon --skip-health --skip-skills --accept-risk --json',
  ].filter(Boolean).join(' ')

  return { envBlock: lines.join('\n'), onboardFlags }
}
