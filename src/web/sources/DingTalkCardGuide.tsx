import { useState } from 'react'
import './dingtalk-card-guide.css'

const variables = [
  ['title', '字符串', '卡片标题'],
  ['text', '字符串或 Markdown', '待确认的问题，保留完整操作范围'],
  ['status', '字符串', 'pending / answered / expired'],
  ['response', '字符串', '回答结果或失效说明'],
  ['options', '数组', '可选，用于展示完整选项列表'],
] as const
const buttons = Array.from({ length: 5 }, (_, index) => index + 1)
const setupText = [
  'SuperAgent 互动确认卡片变量与绑定清单',
  ...variables.map(([name, type, description]) => `${name}（${type}）：${description}`),
  ...buttons.flatMap((number) => [
    `choice${number}Label（字符串）：第 ${number} 个按钮文案`,
    `choice${number}Visible（布尔）：第 ${number} 个按钮是否显示`,
    `第 ${number} 个按钮选择“回传请求”，按钮本身的 ID：choice_${number}`,
  ]),
  '卡片类型选择“消息卡片”。在数据源面板定义普通变量，在组件属性中绑定变量。',
  '标题绑定 title，问题正文绑定 text，结果区域绑定 response；按钮条件渲染绑定 choiceNVisible 为 true 时显示。',
  'status 非 pending 时隐藏或禁用全部按钮。回调方式由 SuperAgent 使用 STREAM。',
  '发布模板并授权机器人应用后，复制模板 ID 回到 Manager 填写并保存来源配置。',
].join('\n')

/** 向导只解释真实模板契约，不在浏览器中创建卡片或发送确认消息。 */
export function DingTalkCardGuide() {
  const [copyStatus, setCopyStatus] = useState('')
  const copySetup = async () => {
    try {
      await navigator.clipboard.writeText(setupText)
      setCopyStatus('已复制变量与按钮绑定清单。')
    } catch {
      setCopyStatus('无法自动复制，可展开下方清单后手动复制。')
    }
  }

  return (
    <details className="dingtalk-card-guide">
      <summary>还没有模板？查看创建引导</summary>
      <div className="dt-card-guide-content">
        <p>首次在钉钉发布一个通用模板，之后确认、批准、取消和方案选择都可以复用。</p>
        <ol className="dt-card-guide-steps">
          <li>
            <strong>打开钉钉开放平台，创建互动卡片模板。</strong>
            <p>
              使用有模板管理权限的账号进入卡片平台，点击“新建模板”，类型选择“消息卡片”，可命名为“SuperAgent
              互动确认”。{' '}
              <a href="https://open-dev.dingtalk.com/fe/card" target="_blank" rel="noreferrer">
                打开钉钉卡片平台
              </a>
            </p>
          </li>
          <li>
            <strong>添加变量，绑定标题、正文与结果区域。</strong>
            <p>
              在“数据源面板”定义普通变量，再在组件属性中点击“绑定变量”。标题绑定 <code>title</code>
              ，问题正文绑定 <code>text</code>，结果区域绑定 <code>response</code>。
            </p>
            <div className="dt-card-guide-table">
              <table>
                <thead>
                  <tr>
                    <th>变量名</th>
                    <th>类型</th>
                    <th>用途</th>
                  </tr>
                </thead>
                <tbody>
                  {variables.map(([name, type, description]) => (
                    <tr key={name}>
                      <td>
                        <code>{name}</code>
                      </td>
                      <td>{type}</td>
                      <td>{description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </li>
          <li>
            <strong>配置五个回传按钮，按需自动显示。</strong>
            <p>
              每个按钮选择“回传请求”，按下表设置按钮本身的 ID 和文案变量，在“条件渲染”中设置可见性变量为 true
              时显示。按钮 ID 不要填到自定义回传参数中。
              <code>status</code> 不是 <code>pending</code> 时隐藏或禁用全部按钮。
            </p>
            <div className="dt-card-guide-table">
              <table>
                <thead>
                  <tr>
                    <th>按钮 ID（回传）</th>
                    <th>文案变量（字符串）</th>
                    <th>可见性变量（布尔）</th>
                  </tr>
                </thead>
                <tbody>
                  {buttons.map((number) => (
                    <tr key={number}>
                      <td>
                        <code>choice_{number}</code>
                      </td>
                      <td>
                        <code>choice{number}Label</code>
                      </td>
                      <td>
                        <code>choice{number}Visible</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className="sm" onClick={copySetup}>
              复制变量与按钮绑定清单
            </button>
            <output className="hint" aria-live="polite">
              {copyStatus}
            </output>
            <details className="dt-card-guide-copy">
              <summary>展开清单，手动复制</summary>
              <pre>{setupText}</pre>
            </details>
          </li>
          <li>
            <strong>发布模板，为机器人开通权限。</strong>
            <p>
              先预览问题、按钮和已回答状态，再点击“发布”。官方普通模板发布后不可修改，请确认绑定正确。
              为机器人应用开通“互动卡片实例写权限”（<code>Card.Instance.Write</code>）。 SuperAgent 使用
              Stream 接收点击回调；这里不需要填写公网回调地址。{' '}
              <a
                href="https://open.dingtalk.com/document/development/create-and-deliver-cards"
                target="_blank"
                rel="noreferrer"
              >
                查看卡片接口与权限说明
              </a>
            </p>
          </li>
          <li>
            <strong>复制已发布模板的 ID，回填并保存。</strong>
            <p>
              从模板列表进入对应模板，复制模板 ID，确认已发布后回到上方选择“输入新模板 ID…”并粘贴。
              “记住此模板”仅将 ID 加入本浏览器下拉列表，保存本页的钉钉来源配置后才会对项目生效。
            </p>
          </li>
        </ol>
        <div className="dt-card-guide-preview" aria-label="互动确认卡片示意">
          <div className="hint">卡片效果示意</div>
          <strong>SuperAgent · 待确认</strong>
          <p>示例项目的本次部署使用哪种方案？</p>
          <div className="row">
            <button type="button" disabled>
              蓝绿部署
            </button>
            <button type="button" disabled>
              滚动部署
            </button>
            <button type="button" disabled>
              取消本次部署
            </button>
          </div>
          <p className="hint">文案和选项由 Agent 按问题生成；已回答或失效的卡片会收起按钮。</p>
        </div>
      </div>
    </details>
  )
}
