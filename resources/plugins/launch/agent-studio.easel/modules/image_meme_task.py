"""Bind the original meme skill to the existing workspace image API."""
import factory_cli


def instructions(paths):
    return ('## 表情包共享模块接线\n完整原meme_ops.py原样保留。优先用岗位原生easel_image_edit，'
            '或插件images.process，JSON含operation=meme、inputPath、outputPath；'
            'layout为overlay/top-bar/bottom-bar。overlay用top或bottom，bar优先caption，'
            '也可回退到top/bottom；可选stroke、noUpper、barColor、textColor、fontPath。'
            '英文默认大写只影响overlay；bar配文保持大小写。字号/换行/描边用原算法，'
            '不重写绘图脚本。原输出转RGB，不声称PNG保留透明背景。'
            '所有输入、输出、用户字体都是执行工作区相对路径，不能覆盖原图或已有输出。'
            '其他系统Agent以operation=image.meme加相同字段，' + factory_cli.FILE_CALL + '。'
            '字体先复用执行宿主已有字体；确实缺少时共享模块按需下载官方Noto中文字体到宿主缓存并复用。下载失败明确报告；显式fontPath错误不替换，不自行安装其他依赖。'
            '核对实际path/width/height/format/byteLength/sha256及原脚本moduleHash。'
            '不另建Agent、解释器、编排或素材owner，不读取凭据；不执行平台发布。')
