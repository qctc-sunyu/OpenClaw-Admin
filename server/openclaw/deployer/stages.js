/**
 * 部署阶段行解析器
 * 识别 ::stage::<name>、::error::<code>、::meta::<key>::<val>
 */

export const STAGES = ['preflight', 'download', 'install', 'configure', 'verify', 'done']

/**
 * 解析单行输出
 * @param {string} line
 * @returns {{ type: 'stage'|'error'|'meta'|'log', stage?, code?, key?, value?, content? }}
 */
export function parseLine(line) {
  if (!line) return { type: 'log', content: '' }
  const stageMatch = line.match(/^::stage::(.+)$/)
  if (stageMatch) return { type: 'stage', stage: stageMatch[1].trim() }
  const errorMatch = line.match(/^::error::(.+)$/)
  if (errorMatch) return { type: 'error', code: errorMatch[1].trim() }
  const metaMatch = line.match(/^::meta::([^:]+)::(.*)$/)
  if (metaMatch) return { type: 'meta', key: metaMatch[1].trim(), value: metaMatch[2].trim() }
  return { type: 'log', content: line }
}

/**
 * 解析数据块并分组为事件
 * @param {string} chunk - stdout/stderr chunk
 * @param {string} currentStage - 当前阶段
 * @returns {{ events: object[], newStage: string }}
 */
export function parseChunk(chunk, currentStage) {
  const lines = chunk.split('\n')
  const events = []
  let stage = currentStage

  for (const raw of lines) {
    const line = raw.trimEnd()
    const parsed = parseLine(line)
    if (parsed.type === 'stage') {
      stage = parsed.stage
      events.push({ type: 'stage', stage })
    } else if (parsed.type === 'error') {
      events.push({ type: 'error', code: parsed.code, stage })
    } else if (parsed.type === 'meta') {
      events.push({ type: 'meta', key: parsed.key, value: parsed.value, stage })
    } else {
      events.push({ type: 'log', content: line, stage })
    }
  }
  return { events, newStage: stage }
}
