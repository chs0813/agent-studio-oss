"""Pristine provider execution, current MiniMax boundary and credential-safe real receipts."""
import json,urllib.error,urllib.request,urllib.parse,uuid
from types import SimpleNamespace
MINIMAX_BASE={'cn':'https://api.minimax.cn','global':'https://api.minimax.io'}
MINIMAX_MODELS={'speech-2.8-hd','speech-2.8-turbo','speech-2.6-hd','speech-2.6-turbo','speech-02-hd','speech-02-turbo','speech-01-hd','speech-01-turbo'}
def speech_model(explicit,values):
 selected=explicit or values.get('MINIMAX_TTS_MODEL')
 origin='explicit' if explicit else 'speech-specific-host'
 legacy=values.get('MINIMAX_MODEL','')
 if not selected and legacy.startswith('speech-'):selected=legacy;origin='legacy-speech-host'
 if not selected:selected='speech-2.8-hd';origin='speech-default-generic-model-ignored' if legacy else 'speech-default'
 if selected not in MINIMAX_MODELS:raise ValueError('Choose a supported MiniMax speech model')
 return selected,origin

class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):return None

def bind(ns,request,events):
 opener=urllib.request.build_opener(NoRedirect)
 ns['urllib']=SimpleNamespace(request=SimpleNamespace(Request=urllib.request.Request,urlopen=opener.open),error=urllib.error,parse=urllib.parse)
 def instrument(fn,method):
  def actual(url,*args,**options):
   parsed=urllib.parse.urlsplit(url)
   if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password:raise ValueError('Voice provider requires host-configured HTTPS endpoint')
   event={'url':parsed._replace(query='',fragment='').geturl(),'method':method,'queryFields':sorted({k for k,v in urllib.parse.parse_qsl(parsed.query,keep_blank_values=True)})};events.append(event)
   if method=='JSON' and len(args)>1 and isinstance(args[1],dict):
    body=args[1];voice=body.get('voice_setting') or {};audio=body.get('audio_setting') or {}
    event['requestMetadata']={'model':body.get('model'),'voiceId':voice.get('voice_id'),'speed':voice.get('speed'),'emotion':voice.get('emotion'),'audioFormat':audio.get('format')}
   try:result=fn(url,*args,**options)
   except urllib.error.HTTPError as error:event['httpStatus']=error.code;raise ValueError('Voice provider HTTP rejection: '+str(error.code)) from None
   except (OSError,ValueError):raise ValueError('Voice provider transport failed') from None
   code=(result.get('base_resp') or {}).get('status_code',0) if isinstance(result,dict) else 0
   event['providerCode']=code
   if code:raise ValueError('Voice provider response rejected: '+str(code))
   return result
  return actual
 ns['http_json']=instrument(ns['http_json'],'JSON');ns['http_multipart']=instrument(ns['http_multipart'],'multipart')
 def minimax(a,out):
  key=ns['require_env']('MINIMAX_API_KEY');model,model_origin=speech_model(a.model,ns['os'].environ)
  voice={'voice_id':a.voice_id,'speed':a.speed};emotion=ns['minimax_emotion'](getattr(a,'emotion',None))
  if emotion!='neutral':voice['emotion']=emotion
  payload={'model':model,'text':a.text,'voice_setting':voice,'audio_setting':{'format':out.suffix.lstrip('.')},'output_format':'hex'}
  result=ns['http_json'](MINIMAX_BASE[request.get('region','cn')]+'/v1/t2a_v2',{'Authorization':'Bearer '+key},payload)
  events[-1]['modelReferenceSource']=model_origin
  audio=(result.get('data') or {}).get('audio')
  if not isinstance(audio,str) or not audio or len(audio)>128*1024*1024:raise ValueError('MiniMax speech did not return bounded hex audio')
  try:raw=bytes.fromhex(audio)
  except ValueError:raise ValueError('MiniMax speech returned invalid hex audio') from None
  return ns['_save_bytes'](raw,out)
 def enroll(a):
  key=ns['require_env']('MINIMAX_API_KEY');headers={'Authorization':'Bearer '+key};base=MINIMAX_BASE[request.get('region','cn')]
  uploaded=ns['http_multipart'](base+'/v1/files/upload',headers,{'purpose':'voice_clone'},'file',ns['Path'](a.sample));file_id=((uploaded.get('file') or {}).get('file_id')) or uploaded.get('file_id')
  if isinstance(file_id,bool) or not str(file_id).isdigit():raise ValueError('MiniMax upload did not confirm a file ID')
  events[-1]['uploadedFileId']=str(file_id);voice_id=a.name or 'StudioVoice_'+uuid.uuid4().hex[:16]
  try:ns['http_json'](base+'/v1/voice_clone',headers,{'file_id':int(file_id),'voice_id':voice_id})
  except (ValueError,SystemExit) as error:raise ValueError('MiniMax sample uploaded, voice not confirmed; uploaded file ID='+str(file_id)+'; '+(str(error) if isinstance(error,ValueError) else 'provider rejected enrollment')) from None
  return voice_id
 def compatible(a,out):
  from media_http import post_audio
  model=a.model or ns['os'].environ.get('VOICE_MODEL','').strip() or 'tts-1'
  payload={'model':model,'input':a.text,'response_format':out.suffix.lstrip('.') or 'mp3','speed':a.speed}
  voice=a.voice_id or (None if model=='auto' else 'alloy')
  if voice:payload['voice']=voice
  instructions=ns['instruct_text'](getattr(a,'emotion',None))
  if instructions:
   if ns['os'].environ.get('VOICE_INSTRUCT_MODE','field').strip().lower()=='inline':payload['input']=instructions+ns['os'].environ.get('VOICE_INSTRUCT_DELIM','<|endofprompt|>')+a.text
   else:payload['instructions']=instructions
  base=ns['require_env']('VOICE_BASE_URL').rstrip('/')
  raw,receipt=post_audio(base+'/audio/speech',ns['require_env']('VOICE_API_KEY'),payload)
  events.append({'url':receipt['endpoint'],'method':'POST','httpStatus':receipt['httpStatus'],
                 'requestMetadata':{'model':model,'voiceId':voice,'speed':a.speed,'audioFormat':payload['response_format']},
                 **{k:receipt[k] for k in ['resolvedProvider','resolvedModel'] if k in receipt}})
  return ns['_save_bytes'](raw,out)
 ns['clone_openai']=compatible
 ns['clone_minimax']=minimax;ns['enroll_minimax']=enroll
