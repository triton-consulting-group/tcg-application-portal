import React, { useEffect, useState } from "react";
import { getFileUrl } from "./api";

export default function PrivateImage({ file, alt, ...props }) {
  const [resolved, setResolved] = useState(null);
  useEffect(() => {
    let active = true;
    if (file) getFileUrl(file).then(url => { if (active) setResolved({ file, url }); });
    return () => { active = false; };
  }, [file]);
  return <img {...props} alt={alt} src={(resolved && resolved.file === file && resolved.url) || "/default-profile.svg"} />;
}
