// Private testing only. Public posting requires a TikTok audit.
export function creatorSettings(data){
  const levels=data?.privacy_level_options
  const max=data?.max_video_post_duration_sec
  if(!Array.isArray(levels)||!levels.includes('SELF_ONLY')||!data.creator_nickname||!(Number.isFinite(max)&&max>0))
    throw Error('TikTok is not accepting private posts for this creator right now.')
  return {nickname:data.creator_nickname,username:data.creator_username,max,
    comment:data.comment_disabled===false,duet:data.duet_disabled===false,stitch:data.stitch_disabled===false}
}

export function directInfo(settings,creator,caption){
  if(settings?.privacy!=='SELF_ONLY'||settings.consent!==true||settings.privateAccount!==true||settings.branded!==false)
    throw Error('Private account, Only me and explicit approval required. Paid partnerships are unavailable.')
  if(!caption||caption.length>2200)throw Error('Use a caption of up to 2,200 characters.')
  if(!Number.isFinite(settings.duration)||settings.duration<=0||settings.duration>creator.max)
    throw Error('Check video duration. TikTok limit is '+creator.max+' seconds.')
  const info={title:caption,privacy_level:'SELF_ONLY',brand_content_toggle:false,
    brand_organic_toggle:settings.ownBrand===true,is_aigc:settings.ai===true}
  for(const key of ['comment','duet','stitch']){
    if(settings[key]===true&&!creator[key])throw Error('TikTok has disabled '+key+'. Review this post again.')
    info['disable_'+key]=settings[key]!==true
  }
  return info
}
