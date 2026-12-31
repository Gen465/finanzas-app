# Puts the three documents into playground/index.html. Needs pandoc. Run after editing a .md file or index.src.html.
import os, re, subprocess
R = os.path.dirname(os.path.abspath(__file__)) + '/'
def md(f):
    h=subprocess.run(['pandoc','-f','gfm','-t','html','--wrap=none',R+f],capture_output=True,text=True,check=True).stdout
    h=h.replace('src="playground/','src="').replace('<table>','<div class="scroll"><table>').replace('</table>','</table></div>')
    return re.sub(r' id="[^"]*"','',h)
t=open(R+'playground/index.src.html').read()
open(R+'playground/index.html','w').write(t.replace('<!--ASSESSMENT-->',md('1-assessment.md')).replace('<!--COMBINED-->',md('3-combined-design.md')).replace('<!--COMPARISON-->',md('2-concepts-and-comparison.md')))
