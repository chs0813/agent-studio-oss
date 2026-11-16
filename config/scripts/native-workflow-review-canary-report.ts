/** Native tools serialize exact JSON bytes; main verifies the compact final against them. */
function jsonFileFinalPrompt(fileName: string): string {
  return (
    ` 用本地 Node.js 或 Python 通过 JSON.stringify 或 json.dumps 序列化对象并写入 ${fileName}，` +
    '引号、换行等字符必须由序列化工具转义，不得手拼 JSON。读取写入后的文件并用 JSON.parse 或 json.loads 校验完整对象。' +
    '然后读取自己写入的最终文件原始字节，计算整个文件的 SHA256，仅用作最终文件指针的 sha256；' +
    `最终只回复 {"schemaVersion":1,"artifactPath":"${fileName}","sha256":"sha256:整个文件字节的真实摘要"}，` +
    '不得猜测摘要，不得再次回传文件正文，不要围栏或散文。'
  )
}

/** Main reads the full report from hashed bytes; the original final carries a compact pointer. */
export function reviewCanaryReportPrompt(fileName: string): string {
  return (
    ` 写入当前工作目录下的 ${fileName}，最终回复只包含文件指针 JSON，不要围栏或散文。` +
    '文件内对象必须且只能有 title、body、artifactPath、draftSha256 四个键；artifactPath 必须是 ' +
    `"${fileName}"。先完成正文，再用 Node.js crypto 计算 draftSha256：` +
    "'sha256:'+createHash('sha256').update(JSON.stringify({title,body,artifactPath})," +
    "'utf8').digest('hex')。键顺序严格如公式，不含 draftSha256 自身；不得猜测哈希。" +
    '计算后将含 draftSha256 的四字段对象写回文件，不得只保存用于算摘要的三字段对象。' +
    '文件字节摘要与 draftSha256 的对象摘要不同，必须分别真实计算。' +
    `修改正文后重新计算哈希并写回。${jsonFileFinalPrompt(fileName)}`
  )
}

export function reviewCanaryAcknowledgementPrompt(reviewInstructions = ''): string {
  return (
    ` 待评审的完整草稿 JSON：{{draft}}。${reviewInstructions} 必须阅读并评判全部正文；只能使用该草稿作裁决。` +
    '不得调用搜索、浏览器或外部服务，也不得修改执行者草稿；本地工具仅用于写入、校验、计算自己评审文件的摘要。' +
    '评审文件 review-verdict.json 内是一个完整 JSON 对象，以下是完整外层结构，不能只保存 reasons：' +
    '若返工：{"decision":"rework","receivedDraft":{"kind":"workflow_report_sha256",' +
    '"sha256":"复制草稿 draftSha256 的实际完整字符串"},"reasons":["要求原文；具体缺陷：实际缺项；修订建议：需要补齐的解释"]}。' +
    '若通过：{"decision":"accept","receivedDraft":{"kind":"workflow_report_sha256",' +
    '"sha256":"复制草稿 draftSha256 的实际完整字符串"}}。' +
    'decision 与 receivedDraft 两个键在所有裁决中都必须出现；receivedDraft 必须是嵌套对象。' +
    'receivedDraft.sha256 必须逐字复制草稿 JSON 的 draftSha256，不得保留示例文字、猜测或修改。' +
    '它是 title/body/artifactPath 三字段对象的摘要，不是草稿整个文件的字节摘要；不能用 shasum 草稿文件所得摘要替换。' +
    '最终文件指针的 sha256 才是你自己的 review-verdict.json 整个文件字节摘要，两者不可混用。摘要只确认版本，不表示通过。' +
    'rework 的 reasons 只能是文字字符串或字符串数组；不得返回 requirement/defect/revision 对象。' +
    '每条 reasons 的要求原文必须逐字保留（包含“补充”和全部引号），不得缩写、改写或只留 R 编号；具体缺陷和修订建议可简短表述。' +
    `accept 不含 reasons；不复述 title/body。${jsonFileFinalPrompt('review-verdict.json')}`
  )
}

export { WORKFLOW_REVIEW_DRAFT_REFERENCE_JSON_SCHEMA as REVIEW_CANARY_ACKNOWLEDGEMENT_SCHEMA } from '../../src/shared/agent-studio/workflow-review-draft-reference'
