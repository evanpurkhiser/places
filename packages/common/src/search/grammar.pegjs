{
  const {nodes} = options;
  const span = () => ({text: text(), location: location()});
}

query = _ expression:or_expression? _ { return expression ?? null; }
standalone_value
  = _ result:(function / reference / quoted_string / standalone_string) _ { return result; }
standalone_string
  = !function_start chars:$([^\r\n]+) {
      return nodes.string([...chars.trim()], false, span());
    }
function_start = identifier '('

or_expression
  = first:and_expression rest:(_ or_operator _ next:and_expression { return next; })* {
      return nodes.logical('or', first, rest, span());
    }

and_expression
  = first:annotated_expression rest:(and_separator next:annotated_expression { return next; })* {
      return nodes.logical('and', first, rest, span());
    }

and_separator = _ and_operator _ / whitespace !and_operator !or_operator

annotated_expression
  = base:unary_expression attrs:attributes? {
      return attrs ? nodes.annotate(base, attrs, span()) : base;
    }

unary_expression
  = negation _ expression:unary_expression { return nodes.unary('not', expression, span()); }
  / group
  / filter

attributes
  = '{' _ first:attribute rest:(_ ',' _ item:attribute { return item; })* _ '}' {
      return [first, ...rest];
    }

attribute
  = name:identifier _ ':' _ value:(quoted_string / attribute_string) {
      return nodes.attribute(name, value, span());
    }

attribute_string
  = chars:[^ \t\r\n{},"\\:]+ { return nodes.string(chars, false, span()); }

group
  = '(' _ expression:or_expression _ ')' { return nodes.unary('group', expression, span()); }

filter
  = key:identifier '[' _ args:arguments? _ ']' {
      return nodes.filter(key, args ?? [], span());
    }

argument = named_argument / positional_argument
named_argument
  = name:identifier ':' _ operator:comparison? _ value:value {
      return nodes.argument(name, operator, value, span());
    }
positional_argument
  = operator:comparison? _ value:value {
      return nodes.argument(null, operator, value, span());
    }

value = function / reference / string
function
  = name:identifier '(' _ args:arguments? _ ')' {
      return nodes.function(name, args ?? [], span());
    }
arguments
  = first:argument rest:(_ ',' _ arg:argument { return arg; })* {
      return [first, ...rest];
    }
reference
  = '@' name:(quoted_string / reference_name) { return nodes.reference(name, span()); }
reference_name
  = value:identifier { return nodes.string([...value], false, span()); }

string = quoted_string / unquoted_string
quoted_string
  = '"' chars:(escape / [^"\\\r\n])* '"' { return nodes.string(chars, true, span()); }
escape
  = '\\' char:["\\*] { return {escaped: char}; }
unquoted_string
  = !'@' chars:[^ \t\r\n()[\],=<>!"\\]+ { return nodes.string(chars, false, span()); }

comparison = '>=' / '<=' / '=' / '>' / '<'
identifier = $([a-zA-Z_] [a-zA-Z0-9_.-]*)
and_operator = 'AND'i ![a-zA-Z0-9_.:\-]
or_operator = 'OR'i ![a-zA-Z0-9_.:\-]
negation = '!'
whitespace = [ \t\r\n]+
_ = [ \t\r\n]*
