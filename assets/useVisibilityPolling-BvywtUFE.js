import{c as v,r as t}from"./index-C8nJ2ETF.js";/**
 * @license lucide-react v0.446.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const b=v("Crown",[["path",{d:"M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z",key:"1vdc57"}],["path",{d:"M5 21h14",key:"11awu3"}]]),m=t.createContext(!0);function h(i,o,a=!0){const c=t.useContext(m),u=t.useRef(i);t.useEffect(()=>{u.current=i},[i]),t.useEffect(()=>{if(!a||!c)return;let n=!1,r=!1,e;const f=()=>{!n&&document.visibilityState==="visible"&&(e=setTimeout(()=>void s(),o))},s=async()=>{if(!(n||r||document.visibilityState!=="visible")){r=!0;try{await u.current()}catch(d){console.error("Background refresh failed",d)}finally{r=!1,f()}}},l=()=>{e&&clearTimeout(e),document.visibilityState==="visible"&&s()};return document.addEventListener("visibilitychange",l),s(),()=>{n=!0,e&&clearTimeout(e),document.removeEventListener("visibilitychange",l)}},[a,o,c])}export{b as C,h as u};
