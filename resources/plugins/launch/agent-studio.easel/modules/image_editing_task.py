"""Route original image instructions to the existing workspace-bound image owner."""
import factory_cli


def instructions(paths):
    return ('## 图像共享模块接线\n原图像脚本和平台尺寸参考原样保留，不直接执行未受限的上游脚本。'
            '优先用当前岗位原生easel_image_edit，参数直接含operation及相应字段；'
            '插件使用images.process。其他系统Agent的请求operation为image.加原operation名（如image.resize），'
            + factory_cli.FILE_CALL + '。'
            '不另建Agent、解释器、编排或素材数据owner，不读取或要求凭据。'
            '原十项operation为info/resize/crop/pad/convert/compress/watermark/round/collage/thumbnail。'
            'info仅在插件images.info或factory CLI的image.info可用，只需inputPath；原生岗位读取尺寸用easel_xhs_note mode=materials。'
            '写操作还需新的outputPath。resize用width/height/percent、keepRatio；'
            'crop用box=[left,top,right,bottom]或width+height；pad用ratio如1:1、background；'
            '原crop_watermark.py的边缘裁切复用crop：先取得源图W/H，P默认40且为正整数；'
            'bottom=[0,0,W,H-P]、top=[0,P,W,H]、left=[P,0,W,H]、right=[0,0,W-P,H]，'
            '显式box优先，quality=92。矩形须在原图内且宽高为正；核对被裁掉的内容与素材使用权限。'
            'convert用format=png/jpg/jpeg/webp且输出扩展名一致；compress用quality、可选maxKb。'
            'watermark用text或imagePath，可选fontPath/position/opacity/size/margin/color/scale；'
            'round用radius或radiusPercent，输出png；collage用inputPaths数组及mode=horizontal/vertical'
            '或grid如2x2，可选gap/background/cellWidth/cellHeight；thumbnail用size。'
            '照片拼图photo-collage复用原collage_3x4.py：inputPaths按layout=2v/2h/3/4提供恰好2/2/3/4张；'
            '可选width/height（默认900/1200）、gap（默认12）、background（#RRGGBB，默认#FFFFFF），'
            '不传quality，保留原脚本的图像编码参数；与通用collage分开选用。'
            '输入/多图/水印/字体/输出均为本工作区相对路径，不传workspace、宿主或解释器参数。'
            'Profile默认值按原技能和创作者画像确定；不杜撰账号名或平台事实。'
            '保持源图不变，不覆盖已有文件；多步操作只串联实际成功产生的文件。'
            '核对真实path/width/height/format/byteLength/sha256，压缩目标为原算法best-effort，'
            '必须检查实际字节；不得把准备好的任务、预览或计划当作已生成。')
