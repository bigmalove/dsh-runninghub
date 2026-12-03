import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// 正文成片宽度：插件只给自己的媒体（data-owner 含 runninghub）注入样式，
// 把 Tavern 的 min(100%,640px) + 70vh(70svh) 两道上限解开，宽度交回正文列宽。
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

test('正文媒体样式：按插件 owner 作用域注入，不动别人的插图', () => {
  assert.match(source, /const CHAT_MEDIA_STYLE_ID = 'dsh-runninghub\/chat-media\.css'/)
  const selectors = source.match(/\.dsh-tavern-plugin-media\[data-owner\*="runninghub" i\][^{]*\{/g) || []
  assert.ok(selectors.length >= 4, '图片、链接、视频、说明各有一条规则，实际 ' + selectors.length)
  for (const selector of selectors) {
    assert.match(selector, /data-owner/, '每条规则都必须带 owner 限定，避免影响其它插件的插图')
  }
  assert.doesNotMatch(source, /\.dsh-tavern-plugin-media\{[^}]*width:100%/, '不能无条件放宽所有插件媒体')
})

test('正文媒体样式：图片按列宽铺满且不再按视口高度收窄', () => {
  const image = /\.dsh-tavern-plugin-media\[data-owner\*="runninghub" i\] img\{([^}]*)\}/.exec(source)
  assert.ok(image, '缺少图片规则')
  const body = image[1]
  assert.match(body, /width:100%/, '宽度要跟随正文列宽')
  assert.match(body, /height:auto/, '保持原始比例')
  assert.match(body, /max-height:none/, '不能再用 70vh 把宽度一起压小')
  assert.match(body, /object-fit:contain/)
})

test('正文媒体样式：容器改成块级，避免 flex-start 下的宽度循环', () => {
  const figure = /\.dsh-tavern-plugin-media\[data-owner\*="runninghub" i\]\{([^}]*)\}/.exec(source)
  assert.ok(figure, '缺少容器规则')
  assert.match(figure[1], /display:block/)
  assert.match(figure[1], /max-width:100%/)
  const link = /\.dsh-tavern-plugin-media\[data-owner\*="runninghub" i\]>a\{([^}]*)\}/.exec(source)
  assert.ok(link, '缺少图片链接规则')
  assert.match(link[1], /width:100%/)
})

test('正文媒体样式：apply 时注入一次，且可重复调用不重复插入', () => {
  assert.match(source, /try \{ installChatMediaCss\(\) \} catch/)
  assert.match(source, /document\.head\.querySelector\(selector\)/)
  assert.match(source, /if \(style\.textContent !== chatMediaCss\) style\.textContent = chatMediaCss/)
})

test('直链媒体渲染器：注册 dsh-runninghub/media 并只渲染同源代理地址', async () => {
  const vm = await import('node:vm')
  let loaded = null
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { loaded = spec } } },
    console,
    URL,
    setTimeout,
    clearTimeout,
  }
  vm.runInNewContext(source, sandbox)
  assert.ok(loaded, 'client.js 应调用 __ModuleLoader__.load')
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useEffect() {},
    useRef() { return { current: null } },
    useState(v) { return [typeof v === 'function' ? v() : v, () => {}] },
  }
  const plugin = loaded.factory(name => (name === 'react' ? React : {}))
  const renderers = new Map()
  plugin.apply({
    tavernUi: {
      registerPanel() {},
      registerMediaRenderer(kind, render) { renderers.set(kind, render) },
    },
  })
  const render = renderers.get('dsh-runninghub/media')
  assert.equal(typeof render, 'function', '必须注册 dsh-runninghub/media 渲染器')

  const videoEl = render({
    item: {
      status: 'ready',
      caption: '片尾',
      data: { mediaKind: 'video', mediaUrl: '/api/dsh-runninghub/media?id=11111111-2222-4333-8444-555555555555&index=0' },
    },
  })
  assert.equal(videoEl.type, 'video')
  assert.equal(videoEl.props.src, '/api/dsh-runninghub/media?id=11111111-2222-4333-8444-555555555555&index=0')

  const imgEl = render({
    item: {
      status: 'ready',
      caption: '漫画页',
      data: { mediaKind: 'image', mediaUrl: '/api/dsh-runninghub/media?id=11111111-2222-4333-8444-555555555555&index=0' },
    },
  })
  // 图片不再包 <a target=_blank>（APK 里会以原图像素打开且不能缩放），改由插件自己的查看器打开。
  assert.equal(typeof imgEl.type, 'function', '图片应交给 ChatImage 组件渲染')
  assert.equal(imgEl.type.name, 'ChatImage')
  assert.equal(imgEl.props.url, '/api/dsh-runninghub/media?id=11111111-2222-4333-8444-555555555555&index=0')
  assert.equal(imgEl.props.caption, '漫画页')

  const rejected = render({
    item: {
      status: 'ready',
      data: { mediaKind: 'video', mediaUrl: 'http://evil.example/a.mp4' },
    },
  })
  assert.equal(rejected, null, '非同源代理地址必须被拒绝')
})

test('正文图片：等宽铺满，点开是可双指缩放的全屏查看器', () => {
  assert.match(source, /function ChatImage\(/)
  assert.match(source, /function ImageViewer\(/)
  assert.match(source, /function stretchChatImage\(/)
  assert.match(source, /img\.rh-chat-image\{[^}]*width:100%!important/)
  assert.match(source, /touchAction: 'none'/, '查看器舞台要接管手势，才能双指缩放')
  assert.match(source, /type: 'pinch'/)
  assert.doesNotMatch(source, /h\('a', \{ href: url, target: '_blank'[^\n]*\n\s*h\('img', \{ src: url, alt: item\.caption/, '正文图片不能再用新窗口打开原图')
})

test('正文图片：新宿主优先用酒馆自己的大图查看器（tavernUi.openImage），旧宿主退回插件自带查看器', () => {
  assert.match(source, /typeof tavernUiApi\?\.openImage === 'function'/)
  assert.match(source, /tavernUiApi\.openImage\(\{ src: url, alt: caption \|\| '插图' \}\)/)
  assert.match(source, /setOpen\(true\)/)
})

test('大图查看器：移动端全屏铺满（挂载到 body + top layer + 100% 视口，不再右侧留边）', () => {
  assert.match(source, /ReactDOM\.createPortal\(viewer, document\.body\)/, '查看器应挂到 document.body，避开楼层/面板包含块裁切')
  assert.match(source, /\.rh-image-viewer,\.rh-image-viewer:modal,\.rh-image-viewer\[open\],\.rh-image-viewer\[popover\]\{[^}]*inset:0!important[^}]*width:100%!important[^}]*height:100%!important[^}]*max-width:none!important/)
  assert.match(source, /dialog\.showPopover\(\)/, 'showModal 不可用时应退回 popover top layer')
  assert.doesNotMatch(source, /className: 'rh-image-viewer'[\s\S]{0,400}width: '100vw'/, '查看器外框不再写死 100vw')
  assert.match(source, /className: 'rh-media-thumb-link'[^}]*onClick: event => openGeneratedImage\(event, image\)/, '工作台图片缩略图点击也走大图查看器')
  assert.match(source, /function watchHostImageViewer\(\)/, '调用宿主 openImage 后应校准 .fork-viewer 铺满完整视口')
  assert.match(source, /tavernUiApi\.openImage\(\{ src: url, alt: caption \|\| '插图' \}\); watchHostImageViewer\(\)/)
  assert.match(source, /function applyFullViewportBox\(node\)/)
})
