"""Pone la identidad «Apple Distribution» SOLO en la configuración Release
del objetivo de la app (Runner), justo antes de archivar en CI.

Por qué así y no en la línea de comandos de xcodebuild: un ajuste pasado por
línea de comandos se aplica a TODOS los objetivos, incluidos los paquetes de
Swift (Firebase, Google…), que no se firman con identidad de distribución y
hacen fallar el archivo con «conflicting provisioning settings». Y sin la
identidad de distribución, Xcode archiva con un perfil de DESARROLLO, que
Apple no crea si la cuenta no tiene ningún iPhone registrado.

No se guarda en el repositorio: el proyecto sigue firmando para desarrollo
en un Mac local, como siempre.

Uso: python3 -I tools/firma-distribucion-ios.py <ruta a project.pbxproj> <bundle id>
"""
import re
import sys

ruta, bundle = sys.argv[1], sys.argv[2]
texto = open(ruta, encoding='utf-8').read()

bloques = list(re.finditer(
    r'\w{24} /\* Release \*/ = \{\s*isa = XCBuildConfiguration;.*?name = Release;\s*\};',
    texto, re.S))
del_runner = [b for b in bloques if f'PRODUCT_BUNDLE_IDENTIFIER = {bundle};' in b.group(0)]
if len(del_runner) != 1:
    sys.exit(f'Se esperaba UNA configuración Release de {bundle}; hay {len(del_runner)}.')

b = del_runner[0]
bloque = b.group(0)
bloque = re.sub(r'\s*"?CODE_SIGN_IDENTITY(\[sdk=iphoneos\*\])?"? = [^;]*;', '', bloque)
bloque = bloque.replace(
    'buildSettings = {',
    'buildSettings = {\n\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution";'
    '\n\t\t\t\t"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";',
    1)
texto = texto[:b.start()] + bloque + texto[b.end():]
open(ruta, 'w', encoding='utf-8').write(texto)
print(f'Release de {bundle}: firma con Apple Distribution')
